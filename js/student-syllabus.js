import { auth, db } from "./firebase-config.js";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

import {
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";


/* =========================================================
   DOM ELEMENTS
========================================================= */

const $ = id => document.getElementById(id);

const totalElement = $("syllabus-total");
const completedElement = $("syllabus-completed");
const pendingElement = $("syllabus-pending");
const percentageElement = $("syllabus-percentage");

const overallProgress = $("syllabus-overall-progress");
const overallDetail = $("syllabus-overall-detail");

const classFilter = $("syllabus-filter-class");
const subjectFilter = $("syllabus-filter-subject");

const syllabusList = $("student-syllabus-list");
const messageElement = $("student-syllabus-message");


/* =========================================================
   STATE
========================================================= */

let assignedClasses = [];
let syllabusRecords = [];

let unsubscribeListeners = [];
let initializationVersion = 0;

let classRecords = new Map();
let loadedClasses = new Set();
let failedClasses = new Set();


/* =========================================================
   GENERAL HELPERS
========================================================= */

function createElement(tag, className, text) {
  const element = document.createElement(tag);

  if (className) {
    element.className = className;
  }

  if (text !== undefined) {
    element.textContent = text;
  }

  return element;
}

function normalize(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function showMessage(message, type = "info") {
  messageElement.textContent = message;

  messageElement.className =
    `syllabus-message ${type}`;

  messageElement.hidden = !message;

  messageElement.setAttribute(
    "role",
    type === "error" ? "alert" : "status"
  );
}

function hideMessage() {
  showMessage("");
}

function renderEmpty(message) {
  syllabusList.replaceChildren(
    createElement(
      "div",
      "syllabus-empty",
      message
    )
  );
}

function getClassName(classData) {
  return (
    classData.className ||
    classData.name ||
    "Assigned Class"
  );
}

function clearListeners() {
  unsubscribeListeners.forEach(unsubscribe => {
    unsubscribe();
  });

  unsubscribeListeners = [];
}

function resetPage() {
  clearListeners();

  assignedClasses = [];
  syllabusRecords = [];

  classRecords.clear();
  loadedClasses.clear();
  failedClasses.clear();

  totalElement.textContent = "—";
  completedElement.textContent = "—";
  pendingElement.textContent = "—";
  percentageElement.textContent = "—";

  overallProgress.value = 0;

  overallDetail.textContent =
    "Waiting for syllabus data...";

  classFilter.replaceChildren(
    new Option("All assigned classes", "all")
  );

  subjectFilter.replaceChildren(
    new Option("All subjects", "all")
  );

  syllabusList.setAttribute("aria-busy", "true");

  renderEmpty("Loading assigned class syllabus...");
}


/* =========================================================
   PROGRESS CALCULATION
========================================================= */

function calculateProgress(records) {
  const total = records.length;

  const completed = records.filter(
    chapter => chapter.isCompleted === true
  ).length;

  const pending = total - completed;

  const percentage = total
    ? Math.round((completed / total) * 100)
    : 0;

  return {
    total,
    completed,
    pending,
    percentage
  };
}

function updateOverview() {

  // Do not show incomplete data as the overall total.

  if (
    failedClasses.size ||
    loadedClasses.size < assignedClasses.length
  ) {
    totalElement.textContent = "—";
    completedElement.textContent = "—";
    pendingElement.textContent = "—";
    percentageElement.textContent = "—";

    overallProgress.value = 0;

    overallDetail.textContent =
      failedClasses.size
        ? "Complete syllabus progress is unavailable."
        : "Loading syllabus progress...";

    return;
  }

  const progress = calculateProgress(
    syllabusRecords
  );

  totalElement.textContent = progress.total;

  completedElement.textContent =
    progress.completed;

  pendingElement.textContent =
    progress.pending;

  percentageElement.textContent =
    `${progress.percentage}%`;

  overallProgress.value =
    progress.percentage;

  overallDetail.textContent = progress.total
    ? `${progress.completed} of ${progress.total} chapters completed across your assigned classes.`
    : "No syllabus chapters have been added yet.";
}


/* =========================================================
   STUDENT CLASS ASSIGNMENT
========================================================= */

function isAssignedClass(classData, profile, uid) {
  const classId = String(classData.id || "");

  const assignedIds = [
    profile.classId,
    profile.assignedClassId,
    ...(Array.isArray(profile.classIds)
      ? profile.classIds : []),
    ...(Array.isArray(profile.assignedClassIds)
      ? profile.assignedClassIds : [])
  ].filter(Boolean).map(String);

  const studentIds = Array.isArray(classData.studentIds)
    ? classData.studentIds.map(String)
    : [];

  return (
    classData.academyId === profile.academyId &&
    classData.status === "active" &&
    (
      assignedIds.includes(classId) ||
      studentIds.includes(String(uid))
    )
  );
}

async function loadAssignedClasses(profile, uid) {

  const classesQuery = query(
    collection(db, "classes"),
    where("academyId", "==", profile.academyId)
  );

  const snapshot = await getDocs(classesQuery);

  return snapshot.docs

    .map(item => ({
      ...item.data(),
      id: item.id
    }))

    .filter(classData => {

      const status = normalize(classData.status);

      if (
        ["inactive", "cancelled", "canceled"]
          .includes(status)
      ) {
        return false;
      }

      return isAssignedClass(
        classData,
        profile,
        uid
      );
    })

    .sort((a, b) =>
      getClassName(a).localeCompare(
        getClassName(b)
      )
    );
}


/* =========================================================
   CLASS SUBJECTS
========================================================= */

function getClassSubjects(classData) {

  const subjectMap = new Map();

  function addSubject(name, teacherName = "") {

    const subjectName = String(name || "").trim();

    if (!subjectName) return;

    const key = normalize(subjectName);

    if (!subjectMap.has(key)) {

      subjectMap.set(key, {
        key,
        name: subjectName,
        teacherNames: new Set()
      });

    }

    if (teacherName) {
      subjectMap.get(key).teacherNames.add(
        String(teacherName)
      );
    }
  }

  // Subjects assigned in the actual class document.

  const subjects = Array.isArray(classData.subjects)
    ? classData.subjects
    : [];

  subjects.forEach(subject => {

    if (typeof subject === "string") {
      addSubject(subject);
      return;
    }

    if (!subject) return;

    addSubject(
      subject.subjectName || subject.name,
      subject.teacherName || ""
    );

  });

  // Support older class documents.

  if (classData.subject) {

    addSubject(
      classData.subject,
      classData.teacherName || ""
    );

  }

  // Include existing syllabus subjects.

  syllabusRecords

    .filter(record =>
      record.classId === classData.id
    )

    .forEach(record => {

      addSubject(
        record.subject || "General",
        record.teacherName || ""
      );

    });

  return [...subjectMap.values()]

    .map(subject => ({
      ...subject,
      teacherNames: [...subject.teacherNames]
    }))

    .sort((a, b) =>
      a.name.localeCompare(b.name)
    );
}


/* =========================================================
   FILTERS
========================================================= */

function populateClassFilter() {

  const previousValue = classFilter.value;

  classFilter.replaceChildren(
    new Option("All assigned classes", "all")
  );

  assignedClasses.forEach(classData => {

    classFilter.appendChild(
      new Option(
        getClassName(classData),
        classData.id
      )
    );

  });

  if (
    assignedClasses.some(
      item => item.id === previousValue
    )
  ) {
    classFilter.value = previousValue;
  }
}

function getFilteredClasses() {

  const selectedClass = classFilter.value;

  return assignedClasses.filter(classData =>

    selectedClass === "all" ||
    classData.id === selectedClass

  );
}

function populateSubjectFilter() {

  const previousValue = subjectFilter.value;

  const subjectMap = new Map();

  getFilteredClasses().forEach(classData => {

    getClassSubjects(classData).forEach(subject => {

      subjectMap.set(
        subject.key,
        subject.name
      );

    });

  });

  subjectFilter.replaceChildren(
    new Option("All subjects", "all")
  );

  [...subjectMap.entries()]

    .sort((a, b) =>
      a[1].localeCompare(b[1])
    )

    .forEach(([key, name]) => {

      subjectFilter.appendChild(
        new Option(name, key)
      );

    });

  if (subjectMap.has(previousValue)) {
    subjectFilter.value = previousValue;
  }
}


/* =========================================================
   CHAPTER SORTING
========================================================= */

function timestampValue(value) {

  if (value && typeof value.toMillis === "function") {
    return value.toMillis();
  }

  if (value && typeof value.seconds === "number") {
    return value.seconds * 1000;
  }

  if (!value) return 0;

  const parsed = new Date(value).getTime();

  return Number.isFinite(parsed)
    ? parsed
    : 0;
}

function sortChapters(records) {

  return [...records].sort((a, b) => {

    const difference =
      timestampValue(a.createdAt) -
      timestampValue(b.createdAt);

    if (difference !== 0) {
      return difference;
    }

    return String(a.chapterTitle || "")
      .localeCompare(
        String(b.chapterTitle || "")
      );

  });
}


/* =========================================================
   RENDER CHAPTER ROW
========================================================= */

function renderChapter(chapter, index) {

  const completed = chapter.isCompleted === true;

  const row = createElement(
    "div",
    "syllabus-chapter-row"
  );

  const number = createElement(
    "span",
    "syllabus-chapter-number",
    index + 1
  );

  const title = createElement(
    "span",
    "syllabus-chapter-name",
    chapter.chapterTitle || "Untitled Chapter"
  );

  const status = createElement(
    "span",

    `syllabus-status ${
      completed ? "completed" : "pending"
    }`,

    completed ? "Completed" : "Pending"
  );

  row.append(
    number,
    title,
    status
  );

  return row;
}


/* =========================================================
   RENDER SUBJECT CARD
========================================================= */

function renderSubjectCard(classData, subject) {

  const chapters = sortChapters(

    syllabusRecords.filter(record =>

      record.classId === classData.id &&

      normalize(record.subject || "General")
        === subject.key

    )

  );

  const progress = calculateProgress(chapters);

  const card = createElement(
    "article",
    "syllabus-subject-card"
  );

  const header = createElement(
    "div",
    "syllabus-subject-header"
  );

  const heading = createElement(
    "div",
    "syllabus-subject-heading"
  );

  const titleGroup = createElement("div");

  const title = createElement(
    "h4",
    "",
    subject.name
  );

  const teacher = createElement(
    "p",
    "",

    subject.teacherNames.length
      ? `Teacher: ${subject.teacherNames.join(", ")}`
      : "Assigned subject"
  );

  titleGroup.append(title, teacher);

  const percentage = createElement(
    "span",
    "syllabus-subject-percentage",

    `${progress.percentage}%`
  );

  heading.append(
    titleGroup,
    percentage
  );

  const progressBar = createElement(
    "progress",
    "syllabus-progress"
  );

  progressBar.max = 100;
  progressBar.value = progress.percentage;

  progressBar.setAttribute(
    "aria-label",
    `${subject.name} syllabus progress`
  );

  const detail = createElement(
    "p",
    "syllabus-progress-text",

    `${progress.completed} of ${progress.total} chapters completed · ${progress.pending} pending`
  );

  header.append(
    heading,
    progressBar,
    detail
  );

  const chapterList = createElement(
    "div",
    "syllabus-chapter-list"
  );

  if (!chapters.length) {

    chapterList.appendChild(

      createElement(
        "div",
        "syllabus-empty",
        "Syllabus not added yet."
      )

    );

  } else {

    chapters.forEach((chapter, index) => {

      chapterList.appendChild(
        renderChapter(chapter, index)
      );

    });

  }

  card.append(
    header,
    chapterList
  );

  return card;
}


/* =========================================================
   RENDER CLASS GROUP
========================================================= */

function renderClassGroup(classData) {

  const selectedSubject = subjectFilter.value;

  const subjects = getClassSubjects(classData)

    .filter(subject =>

      selectedSubject === "all" ||
      subject.key === selectedSubject

    );

  if (
    !subjects.length &&
    selectedSubject !== "all"
  ) {
    return null;
  }

  const group = createElement(
    "section",
    "syllabus-class-group"
  );

  const header = createElement(
    "div",
    "syllabus-class-header"
  );

  const title = createElement(
    "h3",
    "",
    getClassName(classData)
  );

  const subtitle = createElement(
    "p",
    "",
    "Your assigned class syllabus"
  );

  header.append(title, subtitle);

  group.appendChild(header);

  // Show errors separately for each assigned class.

  if (failedClasses.has(classData.id)) {

    group.appendChild(

      createElement(
        "div",
        "syllabus-message error",
        "Unable to access this class syllabus."
      )

    );

    return group;
  }

  if (!loadedClasses.has(classData.id)) {

    group.appendChild(

      createElement(
        "div",
        "syllabus-empty",
        "Loading class syllabus..."
      )

    );

    return group;
  }

  if (!subjects.length) {

    group.appendChild(

      createElement(
        "div",
        "syllabus-empty",
        "No subjects or syllabus chapters have been added yet."
      )

    );

    return group;
  }

  subjects.forEach(subject => {

    group.appendChild(
      renderSubjectCard(classData, subject)
    );

  });

  return group;
}


/* =========================================================
   RENDER COMPLETE SYLLABUS PAGE
========================================================= */

function renderSyllabus() {

  updateOverview();

  populateSubjectFilter();

  syllabusList.replaceChildren();

  if (!assignedClasses.length) {

    renderEmpty(
      "No assigned classes found. Please contact your academy administrator."
    );

    syllabusList.setAttribute(
      "aria-busy",
      "false"
    );

    return;
  }

  const filteredClasses = getFilteredClasses();

  let renderedGroups = 0;

  filteredClasses.forEach(classData => {

    const group = renderClassGroup(classData);

    if (group) {

      syllabusList.appendChild(group);

      renderedGroups++;

    }

  });

  if (!renderedGroups) {

    renderEmpty(
      "No syllabus found for the selected filters."
    );

  }

  syllabusList.setAttribute(
    "aria-busy",

    String(
      loadedClasses.size < assignedClasses.length
    )
  );
}


/* =========================================================
   REAL-TIME FIREBASE SYLLABUS LISTENERS
========================================================= */

function refreshSyllabusRecords() {

  syllabusRecords = [

    ...classRecords.values()

  ].flat();

  renderSyllabus();

  if (failedClasses.size) {

    showMessage(
      "Some class syllabus records could not be loaded. Check Firestore student syllabus read permissions.",
      "error"
    );

  } else if (
    loadedClasses.size < assignedClasses.length
  ) {

    showMessage(
      "Loading your assigned class syllabus..."
    );

  } else {

    hideMessage();

  }
}

function listenToSyllabus(
  academyId,
  version
) {

  clearListeners();

  classRecords.clear();
  loadedClasses.clear();
  failedClasses.clear();

  syllabusRecords = [];

  if (!assignedClasses.length) {

    hideMessage();

    renderSyllabus();

    return;
  }

  // Query each assigned class separately.

  assignedClasses.forEach(classData => {

    const syllabusQuery = query(

      collection(db, "syllabus"),

      where(
        "academyId",
        "==",
        academyId
      ),

      where(
        "classId",
        "==",
        classData.id
      )

    );

    const unsubscribe = onSnapshot(

      syllabusQuery,

      snapshot => {

        if (version !== initializationVersion) {
          return;
        }

        const records = snapshot.docs.map(item => ({

          ...item.data(),

          id: item.id

        }));

        classRecords.set(
          classData.id,
          records
        );

        loadedClasses.add(classData.id);

        failedClasses.delete(classData.id);

        refreshSyllabusRecords();

      },

      error => {

        if (version !== initializationVersion) {
          return;
        }

        console.error(
          "Syllabus listener failed:",
          classData.id,
          error
        );

        classRecords.delete(classData.id);

        loadedClasses.add(classData.id);

        failedClasses.add(classData.id);

        refreshSyllabusRecords();

      }

    );

    unsubscribeListeners.push(unsubscribe);

  });
}


/* =========================================================
   FILTER EVENTS
========================================================= */

classFilter.addEventListener("change", () => {

  subjectFilter.value = "all";

  renderSyllabus();

});

subjectFilter.addEventListener("change", () => {

  renderSyllabus();

});


/* =========================================================
   STUDENT AUTHENTICATION
========================================================= */

onAuthStateChanged(auth, async user => {

  const version = ++initializationVersion;

  resetPage();

  if (!user) {

    window.location.href = "../login.html";

    return;
  }

  showMessage(
    "Loading your student profile..."
  );

  try {

    const profileSnapshot = await getDoc(

      doc(db, "users", user.uid)

    );

    if (version !== initializationVersion) {
      return;
    }

    if (!profileSnapshot.exists()) {

      throw new Error(
        "Student profile was not found."
      );

    }

    const profile = profileSnapshot.data();

    if (
      profile.role !== "student" ||
      profile.isActive !== true ||
      !profile.academyId
    ) {

      throw new Error(
        "Your student account is inactive or invalid."
      );

    }

    const classes = await loadAssignedClasses(
      profile,
      user.uid
    );

    if (version !== initializationVersion) {
      return;
    }

    assignedClasses = classes;

    populateClassFilter();

    renderSyllabus();

    listenToSyllabus(
      profile.academyId,
      version
    );

  } catch (error) {

    if (version !== initializationVersion) {
      return;
    }

    console.error(
      "Student syllabus initialization failed:",
      error
    );

    showMessage(

      error.code === "permission-denied"

        ? "Firestore denied access. Check your student syllabus and class read permissions."

        : error.message ||
          "Could not load your syllabus.",

      "error"

    );

    renderEmpty(
      "Your syllabus is currently unavailable."
    );

    syllabusList.setAttribute(
      "aria-busy",
      "false"
    );

  }

});
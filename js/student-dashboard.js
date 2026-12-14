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

const $ = selector => document.querySelector(selector);

const dashboard = $(".dashboard-main");

if (!dashboard) {
  console.error("Student dashboard container was not found.");
} else {

  const overviewDescription = $("#student-overview-description");
  const dashboardMessage = $("#student-dashboard-message");

  const announcementList = $("#student-announcements-list");
  const announcementCount = $("#student-announcement-count");
  const announcementSubtitle = $("#student-announcements-subtitle");
  const announcementMessage = $("#student-announcements-message");

  let currentUser = null;
  let currentProfile = null;
  let announcementUnsubscribers = [];

  function setCard(id, value, description) {
    const card = document.getElementById(id);

    if (!card) return;

    card.textContent = String(value);

    const detail = card.parentElement?.querySelector(
      ".stat-description"
    );

    if (detail) {
      detail.textContent = description;
    }
  }

  function showDashboardMessage(message, type = "info") {
    if (!dashboardMessage) return;

    dashboardMessage.textContent = message;
    dashboardMessage.className = `form-message ${type}`;
    dashboardMessage.hidden = !message;

    dashboardMessage.setAttribute(
      "role",
      type === "error" ? "alert" : "status"
    );
  }

  function showAnnouncementMessage(message) {
    if (!announcementMessage) return;

    announcementMessage.textContent = message;
    announcementMessage.hidden = !message;
  }

  function studentName(profile, user) {
    return (
      profile.fullName ||
      profile.name ||
      profile.displayName ||
      user.displayName ||
      user.email ||
      "Student"
    );
  }

  function updateHeaderName(name) {
    document.querySelectorAll(
      "#account-name, [data-account-name], .account-name"
    ).forEach(node => {
      node.textContent = name;
    });
  }

  function makeElement(tag, className, text) {
    const element = document.createElement(tag);

    if (className) {
      element.className = className;
    }

    if (text !== undefined) {
      element.textContent = text;
    }

    return element;
  }

  // ANNOUNCEMENTS

  function announcementDate(item) {
    const value =
      item.createdAt ||
      item.timestamp ||
      item.updatedAt ||
      item.announcementDate ||
      item.date;

    if (value && typeof value.toDate === "function") {
      return value.toDate();
    }

    if (value instanceof Date) {
      return value;
    }

    if (
      typeof value === "string" ||
      typeof value === "number"
    ) {
      const date = new Date(value);

      if (!Number.isNaN(date.getTime())) {
        return date;
      }
    }

    return null;
  }

  function formatAnnouncementDate(item) {
    const date = announcementDate(item);

    if (!date) return "Date unavailable";

    return new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(date);
  }

  function announcementTitle(item) {
    return (
      item.title ||
      item.subject ||
      item.heading ||
      "Announcement"
    );
  }

  function announcementBody(item) {
    return (
      item.message ||
      item.description ||
      item.body ||
      "No announcement details provided."
    );
  }

  function announcementTarget(item) {
    if (item.targetType === "class") {
      const clsLabel = item.className
        ? `Class: ${item.className}`
        : "Class announcement";

      return item.subject
        ? `${clsLabel} · ${item.subject}`
        : clsLabel;
    }

    return "Academy-wide announcement";
  }

  function announcementRaisedBy(item) {
    return (
      item.teacherName ||
      item.postedByName ||
      item.createdByName ||
      (item.teacherId ? "Teacher" : "Academy Admin")
    );
  }

  function formatAnnouncementForDate(item) {
    const raw = item.announcementDate || item.date;

    if (!raw) {
      return formatAnnouncementDate(item);
    }

    if (typeof raw === "string") {
      const match =
        /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());

      if (match) {
        const date = new Date(
          Number(match[1]),
          Number(match[2]) - 1,
          Number(match[3])
        );

        return new Intl.DateTimeFormat("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric"
        }).format(date);
      }
    }

    const parsed = announcementDate(item);

    if (!parsed) return String(raw);

    return new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    }).format(parsed);
  }

  function renderAnnouncementEmpty(title, description) {
    if (!announcementList) return;

    announcementList.replaceChildren();

    const empty = makeElement(
      "div",
      "student-notification-empty"
    );

    const icon = makeElement(
      "div",
      "student-notification-empty-icon",
      "i"
    );

    icon.setAttribute("aria-hidden", "true");

    const heading = makeElement("strong", "", title);
    const paragraph = makeElement("p", "", description);

    empty.append(icon, heading, paragraph);
    announcementList.appendChild(empty);
  }

  function renderAnnouncements(announcements) {
    if (!announcementList) return;

    const sorted = [...announcements]
      .sort((a, b) => {
        const dateA =
          announcementDate(a)?.getTime() || 0;

        const dateB =
          announcementDate(b)?.getTime() || 0;

        return dateB - dateA;
      })
      .slice(0, 5);

    if (announcementCount) {
      announcementCount.textContent = String(sorted.length);

      announcementCount.setAttribute(
        "aria-label",
        `${sorted.length} latest announcements`
      );
    }

    if (announcementSubtitle) {
      announcementSubtitle.textContent = sorted.length
        ? `Showing the latest ${sorted.length} announcement${sorted.length === 1 ? "" : "s"}.`
        : "There are no announcements right now.";
    }

    announcementList.setAttribute("aria-busy", "false");
    announcementList.replaceChildren();

    if (!sorted.length) {
      renderAnnouncementEmpty(
        "No announcements",
        "New academy announcements will appear here."
      );

      return;
    }

    sorted.forEach(item => {
      const row = makeElement(
        "article",
        "student-notification-item"
      );

      const icon = makeElement(
        "div",
        "student-notification-symbol",
        "i"
      );

      icon.setAttribute("aria-hidden", "true");

      const copy = makeElement(
        "div",
        "student-notification-copy"
      );

      const title = makeElement(
        "strong",
        "",
        announcementTitle(item)
      );

      const body = makeElement(
        "p",
        "",
        announcementBody(item)
      );

      const meta = makeElement(
        "div",
        "student-notification-meta"
      );

      const target = makeElement(
        "span",
        "student-notification-category",
        announcementTarget(item)
      );

      const raisedBy = makeElement(
        "span",
        "",
        `Raised by: ${announcementRaisedBy(item)}`
      );

      const forDate = makeElement(
        "span",
        "",
        `For date: ${formatAnnouncementForDate(item)}`
      );

      const date = makeElement(
        "span",
        "",
        `Announcement published at: ${formatAnnouncementDate(item)}`
      );

      meta.append(target, forDate, raisedBy, date);

      copy.append(title, body, meta);

      row.append(icon, copy);

      announcementList.appendChild(row);
    });
  }

  async function loadStudentAnnouncements(academyId) {
    if (!currentUser || !academyId || !announcementList) {
      showAnnouncementMessage(
        "Student or academy information is missing."
      );

      return;
    }

    announcementUnsubscribers.forEach(
      unsubscribe => unsubscribe()
    );

    announcementUnsubscribers = [];

    announcementList.setAttribute("aria-busy", "true");

    renderAnnouncementEmpty(
      "Loading announcements…",
      "Please wait while announcements are loaded."
    );

    const notificationsRef = collection(
      db,
      "notifications"
    );

    const announcementsMap = new Map();

    function refreshAnnouncements() {
      const announcements = [
        ...announcementsMap.values()
      ];

      renderAnnouncements(announcements);
      showAnnouncementMessage("");
    }

    function handleListenerError(error) {
      console.error(
        "Announcement listener error:",
        error
      );

      showAnnouncementMessage(
        error.code === "permission-denied"
          ? "Access denied. Check your Firestore announcement rules."
          : "Could not update announcements. Please try again."
      );

      announcementList.setAttribute(
        "aria-busy",
        "false"
      );
    }

    try {

      // Academy-wide announcements

      const academyQuery = query(
        notificationsRef,
        where("academyId", "==", academyId),
        where("recipientRole", "==", "student"),
        where("type", "==", "announcement"),
        where("targetType", "==", "academy")
      );

      const academyUnsubscribe = onSnapshot(
        academyQuery,

        snapshot => {
          snapshot.docChanges().forEach(change => {
            if (change.type === "removed") {
              announcementsMap.delete(change.doc.id);
            } else {
              announcementsMap.set(change.doc.id, {
                id: change.doc.id,
                ...change.doc.data()
              });
            }
          });

          refreshAnnouncements();

          announcementList.setAttribute(
            "aria-busy",
            "false"
          );
        },

        handleListenerError
      );

      announcementUnsubscribers.push(
        academyUnsubscribe
      );

      // Individual student announcements

      const directQuery = query(
        notificationsRef,
        where("academyId", "==", academyId),
        where("studentId", "==", currentUser.uid)
      );

      const directUnsubscribe = onSnapshot(
        directQuery,

        snapshot => {
          snapshot.docChanges().forEach(change => {
            if (change.type === "removed") {
              announcementsMap.delete(change.doc.id);
              return;
            }

            const data = change.doc.data();

            if (data.type === "announcement") {
              announcementsMap.set(change.doc.id, {
                id: change.doc.id,
                ...data
              });
            }
          });

          refreshAnnouncements();

          announcementList.setAttribute(
            "aria-busy",
            "false"
          );
        },

        handleListenerError
      );

      announcementUnsubscribers.push(
        directUnsubscribe
      );

      // Find enrolled classes

      const classesQuery = query(
        collection(db, "classes"),
        where("academyId", "==", academyId)
      );

      const classesSnapshot = await getDocs(
        classesQuery
      );

      const studentClassIds = [
        currentProfile?.classId,
        currentProfile?.assignedClassId,

        ...(Array.isArray(currentProfile?.classIds)
          ? currentProfile.classIds
          : []),

        ...(Array.isArray(currentProfile?.assignedClassIds)
          ? currentProfile.assignedClassIds
          : [])
      ]
        .filter(Boolean)
        .map(String);

      const studentClassName = String(
        currentProfile?.className ||
        currentProfile?.class ||
        ""
      ).trim().toLowerCase();

      const enrolledClasses = classesSnapshot.docs

        .map(classDoc => ({
          id: classDoc.id,
          ...classDoc.data()
        }))

        .filter(classData => {
          const status = String(
            classData.status || ""
          ).toLowerCase();

          if (
            status &&
            !["active", "scheduled"].includes(status)
          ) {
            return false;
          }

          const classStudents =
            Array.isArray(classData.studentIds)
              ? classData.studentIds.map(String)
              : [];

          const className = String(
            classData.className ||
            classData.name ||
            ""
          ).trim().toLowerCase();

          return (
            classStudents.includes(
              String(currentUser.uid)
            ) ||

            studentClassIds.includes(
              String(classData.id)
            ) ||

            (
              Boolean(studentClassName) &&
              Boolean(className) &&
              studentClassName === className
            )
          );
        });

      // Class-specific announcements

      enrolledClasses.forEach(classData => {
        const classAnnouncementQuery = query(
          notificationsRef,
          where("academyId", "==", academyId),
          where("recipientRole", "==", "student"),
          where("type", "==", "announcement"),
          where("targetType", "==", "class"),
          where("classId", "==", classData.id)
        );

        const unsubscribe = onSnapshot(
          classAnnouncementQuery,

          snapshot => {
            snapshot.docChanges().forEach(change => {
              if (change.type === "removed") {
                announcementsMap.delete(change.doc.id);
              } else {
                announcementsMap.set(change.doc.id, {
                  id: change.doc.id,
                  ...change.doc.data()
                });
              }
            });

            refreshAnnouncements();

            announcementList.setAttribute(
              "aria-busy",
              "false"
            );
          },

          handleListenerError
        );

        announcementUnsubscribers.push(unsubscribe);
      });

      refreshAnnouncements();

      announcementList.setAttribute(
        "aria-busy",
        "false"
      );

    } catch (error) {
      console.error(
        "Could not load student announcements:",
        error
      );

      announcementList.setAttribute(
        "aria-busy",
        "false"
      );

      renderAnnouncementEmpty(
        "Announcements unavailable",
        "Please try again later."
      );

      showAnnouncementMessage(
        error.code === "permission-denied"
          ? "Firestore denied access. Check your student announcement rules."
          : "Could not load announcements."
      );
    }
  }

  // ATTENDANCE OVERVIEW

  async function loadAttendanceOverview(
    academyId,
    studentId
  ) {

    setCard(
      "student-card-attendance",
      "—",
      "Loading attendance…"
    );

    setCard(
      "student-card-attended",
      "—",
      "Loading attended classes…"
    );

    setCard(
      "student-card-missed",
      "—",
      "Loading missed classes…"
    );

    try {
      const attendanceSnapshot = await getDocs(
        query(
          collection(db, "attendance"),
          where("academyId", "==", academyId),
          where("studentId", "==", studentId)
        )
      );

      const attendance = attendanceSnapshot.docs.map(
        item => item.data()
      );

      const marked = attendance.filter(item =>
        [
          "present",
          "absent",
          "late",
          "excused"
        ].includes(
          String(item.status || "").toLowerCase()
        )
      );

      const attended = marked.filter(item =>
        ["present", "late"].includes(
          String(item.status || "").toLowerCase()
        )
      ).length;

      const missed = marked.filter(item =>
        String(item.status || "").toLowerCase()
          === "absent"
      ).length;

      const percentage = marked.length
        ? Math.round(
            (attended / marked.length) * 100
          )
        : null;

      setCard(
        "student-card-attendance",

        percentage === null
          ? "—"
          : `${percentage}%`,

        marked.length
          ? `${attended} out of ${marked.length} marked sessions`
          : "No attendance records yet"
      );

      setCard(
        "student-card-attended",
        attended,
        "Total present and late sessions"
      );

      setCard(
        "student-card-missed",
        missed,
        "Total absent sessions"
      );

    } catch (error) {
      console.error(
        "Student attendance overview could not be loaded:",
        error
      );

      const message =
        error.code === "permission-denied"
          ? "Attendance access unavailable"
          : "Attendance could not be loaded";

      setCard(
        "student-card-attendance",
        "—",
        message
      );

      setCard(
        "student-card-attended",
        "—",
        message
      );

      setCard(
        "student-card-missed",
        "—",
        message
      );
    }
  }

  // STUDENT DASHBOARD

  async function loadStudentDashboard(user) {

    showDashboardMessage(
      "Loading your student account…"
    );

    try {
      const profileSnapshot = await getDoc(
        doc(db, "users", user.uid)
      );

      if (!profileSnapshot.exists()) {
        throw new Error(
          "Your student profile was not found."
        );
      }

      const profile = profileSnapshot.data();

      if (
        profile.role !== "student" ||
        profile.isActive !== true ||
        !profile.academyId
      ) {
        throw new Error(
          "Your account is not an active student account linked to an academy."
        );
      }

      currentUser = user;
      currentProfile = profile;

      const academyId = profile.academyId;

      const name = studentName(profile, user);

      updateHeaderName(name);

      if (overviewDescription) {
        overviewDescription.textContent =
          `Welcome, ${name}. Track your attendance and access your learning resources.`;
      }

      // Load announcements and attendance independently

      await Promise.all([
        loadStudentAnnouncements(academyId),

        loadAttendanceOverview(
          academyId,
          user.uid
        )
      ]);

      showDashboardMessage(
        `Signed in as ${name}. Your academy account is connected.`,
        "success"
      );

    } catch (error) {
      console.error(
        "Student dashboard load failed:",
        error
      );

      showDashboardMessage(
        error.code === "permission-denied"
          ? "Firestore denied access. Check the student profile and academy-scoped read rules."
          : error.message ||
            "Could not load your student dashboard.",

        "error"
      );
    }
  }

  onAuthStateChanged(auth, user => {

    announcementUnsubscribers.forEach(
      unsubscribe => unsubscribe()
    );

    announcementUnsubscribers = [];

    if (!user) {
      currentUser = null;
      currentProfile = null;

      window.location.href = "../login.html";

      return;
    }

    loadStudentDashboard(user);
  });
}
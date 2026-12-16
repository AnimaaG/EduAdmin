import { auth, db } from "./firebase-config.js";

import {
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  deleteDoc,
  query,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

const $ = id => document.getElementById(id);

const messageBox = $("materials-message");

const openSavedFolderBtn = $("open-saved-folder-btn");
const driveShortcutStatus = $("drive-shortcut-status");
const folderUrlInput = $("shared-folder-url-input");
const saveFolderBtn = $("save-folder-shortcut-btn");
const clearFolderBtn = $("clear-folder-shortcut-btn");

const statAssignedClasses = $("stat-assigned-classes");
const statMaterialsCount = $("stat-materials-count");
const statFolderShortcut = $("stat-folder-shortcut");

const uploadForm = $("upload-material-form");
const classSelect = $("material-class-select");
const subjectSelect = $("material-subject-select");
const titleInput = $("material-title");
const sourceTypeSelect = $("material-source-type");

const driveLinkFields = $("drive-link-fields");
const externalLinkFields = $("external-link-fields");

const driveUrlInput = $("material-drive-url");
const videoUrlInput = $("material-video-url");

const testPreviewBtn = $("test-link-preview-btn");
const driveLinkStatus = $("drive-link-status");
const inlinePreviewBox = $("inline-link-preview");
const submitBtn = $("submit-material-btn");

const filterClassSelect = $("filter-class-select");
const filterSubjectSelect = $("filter-subject-select");

const viewTbody = $("view-materials-tbody");
const cleanTbody = $("clean-materials-tbody");

const viewerModal = $("material-viewer-modal");
const viewerTitle = $("viewer-modal-title");
const viewerBody = $("viewer-modal-body");
const closeViewerBtn = $("close-viewer-modal");

let adminProfile = null;
let assignedClasses = [];
let materials = [];

/* =====================================================
   MESSAGE HANDLER
   ===================================================== */

function showMessage(text, type = "info") {

  if (!messageBox) return;

  messageBox.textContent = text;
  messageBox.className = `form-message ${type}`;
  messageBox.hidden = !text;

}

function escapeHTML(val) {

  return String(val ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[ch]));

}

/* =====================================================
   GOOGLE DRIVE HELPERS
   ===================================================== */

function getFolderStorageKey() {

  const uid =
    auth.currentUser?.uid ||
    adminProfile?.uid ||
    "default";

  return `eduadmin_drive_folder_${uid}`;

}

function safeHttpsUrl(value) {

  try {

    const url = new URL(value);

    return url.protocol === "https:"
      ? url.href
      : "";

  } catch {

    return "";

  }

}

function extractDriveFileId(rawUrl) {

  const input = String(rawUrl || "").trim();

  if (!input) return "";

  if (/^[a-zA-Z0-9_-]{15,}$/.test(input)) {
    return input;
  }

  try {

    const parsed = new URL(input);

    if (
      parsed.protocol !== "https:" ||
      !["drive.google.com", "docs.google.com"].includes(parsed.hostname)
    ) {
      return "";
    }

    if (parsed.pathname.includes("/folders/")) {
      return "";
    }

    const match = parsed.pathname.match(
      /\/d\/([a-zA-Z0-9_-]+)/
    );

    const fileId =
      match?.[1] ||
      parsed.searchParams.get("id") ||
      "";

    return /^[a-zA-Z0-9_-]+$/.test(fileId)
      ? fileId
      : "";

  } catch {

    return "";

  }

}

function extractDriveFolderUrl(rawUrl) {

  const input = String(rawUrl || "").trim();

  if (!input) return "";

  if (/^[a-zA-Z0-9_-]{15,}$/.test(input)) {

    return `https://drive.google.com/drive/folders/${input}`;

  }

  try {

    const parsed = new URL(input);

    if (
      parsed.protocol !== "https:" ||
      parsed.hostname !== "drive.google.com"
    ) {
      return "";
    }

    const folderMatch = parsed.pathname.match(
      /\/folders\/([a-zA-Z0-9_-]+)/
    );

    if (folderMatch?.[1]) {

      return `https://drive.google.com/drive/folders/${folderMatch[1]}`;

    }

  } catch {

    return "";

  }

  return "";

}

function buildDriveLinks(rawUrl) {

  const fileId = extractDriveFileId(rawUrl);

  if (!fileId) {

    return {
      driveFileId: "",
      viewUrl: "",
      previewUrl: "",
      imageUrl: ""
    };

  }

  return {
    driveFileId: fileId,
    viewUrl: `https://drive.google.com/file/d/${fileId}/view`,
    previewUrl: `https://drive.google.com/file/d/${fileId}/preview`,
    imageUrl: `https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`
  };

}

function toEmbedVideoUrl(rawUrl) {

  const safeUrl = safeHttpsUrl(rawUrl);

  if (!safeUrl) return "";

  const url = new URL(safeUrl);
  const host = url.hostname.toLowerCase();

  let videoId = "";

  if (host === "youtu.be") {

    videoId = url.pathname.split("/")[1] || "";

  } else if (
    ["youtube.com", "www.youtube.com", "m.youtube.com"].includes(host)
  ) {

    videoId =
      url.searchParams.get("v") ||
      url.pathname.match(
        /\/(?:embed|shorts)\/([A-Za-z0-9_-]+)/
      )?.[1] ||
      "";

  }

  if (/^[A-Za-z0-9_-]{11}$/.test(videoId)) {

    return `https://www.youtube.com/embed/${videoId}`;

  }

  if (
    host === "vimeo.com" ||
    host === "www.vimeo.com" ||
    host === "player.vimeo.com"
  ) {

    const vimeoMatch = url.pathname.match(
      /\/(?:video\/)?(\d+)/
    );

    if (vimeoMatch) {

      return `https://player.vimeo.com/video/${vimeoMatch[1]}`;

    }

  }

  return safeUrl;

}

function detectMaterialType(title, url) {

  const combined =
    `${title || ""} ${url || ""}`.toLowerCase();

  if (
    /\.(png|jpe?g|gif|webp|bmp|svg)(\?|#|\s|$)/i.test(combined)
  ) {
    return "photo";
  }

  if (
    /\.(mp4|mov|webm|mkv|avi)(\?|#|\s|$)/i.test(combined) ||
    /youtube\.com|youtu\.be|vimeo\.com/i.test(combined)
  ) {
    return "video";
  }

  if (
    /\.pdf(\?|#|\s|$)/i.test(combined) ||
    /notes|worksheet|chapter|pdf/i.test(title || "")
  ) {
    return "pdf";
  }

  return "file";

}

/* =====================================================
   SAVED GOOGLE DRIVE FOLDER
   ===================================================== */

function syncFolderShortcutUI() {

  const savedUrl = extractDriveFolderUrl(
    localStorage.getItem(getFolderStorageKey()) || ""
  );

  if (
    folderUrlInput &&
    document.activeElement !== folderUrlInput
  ) {

    folderUrlInput.value = savedUrl;

  }

  if (savedUrl) {

    openSavedFolderBtn.href = savedUrl;
    openSavedFolderBtn.hidden = false;

    statFolderShortcut.textContent = "Saved";

    driveShortcutStatus.textContent =
      "Saved folder shortcut ready. Click Open Saved Drive Folder to upload files.";

  } else {

    openSavedFolderBtn.href = "#";
    openSavedFolderBtn.hidden = true;

    statFolderShortcut.textContent = "Not Set";

    driveShortcutStatus.textContent =
      "Uses your own Google Drive storage. Available storage depends on your Google account.";

  }

}

/* =====================================================
   INLINE FILE PREVIEW
   ===================================================== */

function renderInlinePreview(rawUrl) {

  const trimmed = String(rawUrl || "").trim();

  if (!trimmed) {

    inlinePreviewBox.hidden = true;
    inlinePreviewBox.innerHTML = "";

    driveLinkStatus.className = "link-status-hint";

    driveLinkStatus.textContent =
      "Paste a Google Drive file link for in-app viewing.";

    return;

  }

  const parsed = buildDriveLinks(trimmed);

  if (!parsed.driveFileId) {

    driveLinkStatus.className =
      "link-status-hint warn";

    driveLinkStatus.textContent =
      "Invalid Google Drive file link. Copy a file link, not a folder link.";

    inlinePreviewBox.hidden = true;
    inlinePreviewBox.innerHTML = "";

    return;

  }

  driveLinkStatus.className =
    "link-status-hint ok";

  driveLinkStatus.textContent =
    "Drive file link detected. Check the preview and verify student access separately.";

  inlinePreviewBox.hidden = false;

  inlinePreviewBox.innerHTML = `
    <iframe
      src="${escapeHTML(parsed.previewUrl)}"
      title="Google Drive file preview"
      style="
        width: 100%;
        height: 280px;
        border: 0;
        border-radius: 8px;
        background: #ffffff;
      "
      allow="autoplay; encrypted-media"
      allowfullscreen
    ></iframe>
  `;

}

/* =====================================================
   CLASS AND SUBJECT DROPDOWNS
   ===================================================== */

function getSubjectsForClass(classItem) {

  if (!classItem) return [];

  const subjects = Array.isArray(classItem.subjects)

    ? classItem.subjects
        .map(subject =>
          typeof subject === "string"
            ? subject
            : subject.subjectName || subject.name
        )
        .filter(Boolean)

    : [];

  if (subjects.length) {

    return [...new Set(subjects)];

  }

  return classItem.subject
    ? [classItem.subject]
    : ["General"];

}

function populateClassDropdowns() {

  const optionsHtml = assignedClasses

    .map(classItem => `
      <option value="${escapeHTML(classItem.id)}">
        ${escapeHTML(classItem.className || classItem.name || "Class")}
      </option>
    `)

    .join("");

  classSelect.innerHTML =
    '<option value="">Select class</option>' +
    optionsHtml;

  if (!assignedClasses.length) {

    classSelect.innerHTML =
      '<option value="">No active academy classes</option>';

  }

  statAssignedClasses.textContent =
    String(assignedClasses.length);

  const filterClasses = new Map();

  assignedClasses.forEach(classItem => {

    filterClasses.set(
      classItem.id,
      classItem.className || classItem.name || "Class"
    );

  });

  materials.forEach(item => {

    if (item.classId && !filterClasses.has(item.classId)) {

      filterClasses.set(
        item.classId,
        item.className || "Previous Class"
      );

    }

  });

  const previousFilter = filterClassSelect.value;

  filterClassSelect.innerHTML =
    '<option value="">All Academy Classes</option>' +
    [...filterClasses.entries()]
      .map(([id, name]) => `
        <option value="${escapeHTML(id)}">
          ${escapeHTML(name)}
        </option>
      `)
      .join("");

  if (filterClasses.has(previousFilter)) {

    filterClassSelect.value = previousFilter;

  }

  populateSubjectDropdownForUpload();
  populateSubjectDropdownForFilter();

}

function populateSubjectDropdownForUpload() {

  const selectedClass = assignedClasses.find(
    classItem => classItem.id === classSelect.value
  );

  const subjects = getSubjectsForClass(selectedClass);

  subjectSelect.innerHTML =
    '<option value="">Select subject</option>' +

    subjects.map(subject => `
      <option value="${escapeHTML(subject)}">
        ${escapeHTML(subject)}
      </option>
    `).join("");

}

function populateSubjectDropdownForFilter() {

  const selectedClassId = filterClassSelect.value;

  const classPool = selectedClassId

    ? assignedClasses.filter(
        classItem => classItem.id === selectedClassId
      )

    : assignedClasses;

  const materialPool = selectedClassId

    ? materials.filter(
        item => item.classId === selectedClassId
      )

    : materials;

  const allSubjects = [...new Set([

    ...classPool.flatMap(
      classItem => getSubjectsForClass(classItem)
    ),

    ...materialPool.map(item => item.subject).filter(Boolean)

  ])];

  const previous = filterSubjectSelect.value;

  filterSubjectSelect.innerHTML =
    '<option value="">All Subjects</option>' +

    allSubjects.map(subject => `
      <option value="${escapeHTML(subject)}">
        ${escapeHTML(subject)}
      </option>
    `).join("");

  if (allSubjects.includes(previous)) {

    filterSubjectSelect.value = previous;

  }

}

/* =====================================================
   VIEW MATERIALS LIST
   ===================================================== */

function renderViewList() {

  const classFilter = filterClassSelect.value;
  const subjectFilter = filterSubjectSelect.value;

  const filtered = materials.filter(item => {

    if (
      classFilter &&
      item.classId !== classFilter
    ) {
      return false;
    }

    if (
      subjectFilter &&
      item.subject !== subjectFilter
    ) {
      return false;
    }

    return true;

  });

  if (!filtered.length) {

    viewTbody.innerHTML = `
      <tr>
        <td colspan="7" class="empty-state">
          No study materials found for this selection.
        </td>
      </tr>
    `;

    return;

  }

  viewTbody.innerHTML = filtered.map(item => `

    <tr>

      <td>
        <strong>${escapeHTML(item.title)}</strong>
      </td>

      <td>${escapeHTML(item.className || "—")}</td>

      <td>${escapeHTML(item.subject || "—")}</td>

      <td>
        ${escapeHTML(
          String(item.materialType || "file").toUpperCase()
        )}
      </td>

      <td>
        ${escapeHTML(item.uploadedByName || "Unknown")}
      </td>

      <td>
        ${escapeHTML(item.createdAtDate || "—")}
      </td>

      <td>

        <button
          type="button"
          class="btn btn-secondary"
          data-view-id="${escapeHTML(item.id)}"
        >
          View
        </button>

      </td>

    </tr>

  `).join("");

}

/* =====================================================
   MANAGE MATERIALS LIST
   ===================================================== */

function renderCleanList() {

  if (!materials.length) {

    cleanTbody.innerHTML = `
      <tr>
        <td colspan="6" class="empty-state">
          No materials to manage.
        </td>
      </tr>
    `;

    return;

  }

  cleanTbody.innerHTML = materials.map(item => {

    const openHref = safeHttpsUrl(
      item.viewUrl ||
      item.videoUrl ||
      item.previewUrl
    );

    return `

      <tr>

        <td>
          <strong>${escapeHTML(item.title)}</strong>
        </td>

        <td>
          ${escapeHTML(item.className || "—")}
          ·
          ${escapeHTML(item.subject || "—")}
        </td>

        <td>
          ${escapeHTML(item.uploadedByName || "Unknown")}
        </td>

        <td>
          ${escapeHTML(
            item.sourceType === "drive-file"
              ? "Google Drive"
              : "Video Link"
          )}
        </td>

        <td>

          ${openHref ? `
            <a
              href="${escapeHTML(openHref)}"
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn-secondary"
            >
              Open Link
            </a>
          ` : "Unavailable"}

        </td>

        <td>

      <button type="button" class="btn btn-secondary" data-delete-id="${escapeHTML(item.id)}">Delete (Opens Ad)</button>

        </td>

      </tr>

    `;

  }).join("");

}

/* =====================================================
   MATERIAL VIEWER
   ===================================================== */

function openMaterialViewer(item) {

  viewerTitle.textContent =
    item.title || "Study Material";

  viewerBody.innerHTML = "";

  const imageUrl = safeHttpsUrl(item.imageUrl);
  const previewUrl = safeHttpsUrl(item.previewUrl);

  if (item.materialType === "photo" && imageUrl) {

    const img = document.createElement("img");

    img.src = imageUrl;
    img.alt = item.title || "Material image";

    img.style.maxWidth = "100%";
    img.style.maxHeight = "70vh";
    img.style.borderRadius = "8px";

    viewerBody.appendChild(img);

  } else if (previewUrl) {

    const iframe = document.createElement("iframe");

    iframe.src = previewUrl;
    iframe.title = item.title || "Material preview";

    iframe.style.width = "100%";
    iframe.style.height = "68vh";
    iframe.style.border = "0";

    iframe.allow = "autoplay; encrypted-media";
    iframe.allowFullscreen = true;

    viewerBody.appendChild(iframe);

  } else {

    viewerBody.textContent =
      "Preview unavailable for this item.";

  }

  viewerModal.hidden = false;

}

/* =====================================================
   LOAD ALL ACADEMY MATERIALS
   ===================================================== */

async function loadMaterials() {

  if (!adminProfile?.academyId || !auth.currentUser) {
    return;
  }

  const snap = await getDocs(

    query(

      collection(db, "studyMaterials"),

      where(
        "academyId",
        "==",
        adminProfile.academyId
      )

    )

  );

  materials = snap.docs.map(document => {

    const data = document.data();

    const createdDate = data.createdAt?.toDate

      ? data.createdAt.toDate()

      : null;

    return {

      ...data,

      id: document.id,

      createdAtDate: createdDate

        ? createdDate.toLocaleDateString(
            undefined,
            {
              day: "numeric",
              month: "short",
              year: "numeric"
            }
          )

        : "—",

      createdAtMillis: createdDate
        ? createdDate.getTime()
        : 0

    };

  });

  materials.sort(
    (a, b) => b.createdAtMillis - a.createdAtMillis
  );

  statMaterialsCount.textContent =
    String(materials.length);

  const selectedClass = classSelect.value;
  const selectedSubject = subjectSelect.value;

  populateClassDropdowns();

  if (
    assignedClasses.some(
      classItem => classItem.id === selectedClass
    )
  ) {

    classSelect.value = selectedClass;

    populateSubjectDropdownForUpload();

    if (
      [...subjectSelect.options].some(
        option => option.value === selectedSubject
      )
    ) {

      subjectSelect.value = selectedSubject;

    }

  }

  renderViewList();
  renderCleanList();

}

/* =====================================================
   LOAD ADMIN PROFILE AND ACADEMY CLASSES
   ===================================================== */

async function loadAdminSetup(user) {

  const profileSnap = await getDoc(
    doc(db, "users", user.uid)
  );

  if (!profileSnap.exists()) {

    throw new Error("Admin profile not found.");

  }

  const profile = {

    ...profileSnap.data(),

    uid: user.uid

  };

  if (
    profile.role !== "admin" ||
    profile.isActive !== true ||
    !profile.academyId
  ) {

    throw new Error(
      "Active administrator account is required."
    );

  }

  adminProfile = profile;

  syncFolderShortcutUI();

  const classSnap = await getDocs(

    query(

      collection(db, "classes"),

      where(
        "academyId",
        "==",
        adminProfile.academyId
      )

    )

  );

  assignedClasses = classSnap.docs

    .map(document => ({

      ...document.data(),

      id: document.id

    }))

    .filter(classItem =>

      String(classItem.status || "").toLowerCase() === "active"

    );

  assignedClasses.sort((a, b) =>

    String(a.className || a.name || "").localeCompare(
      String(b.className || b.name || "")
    )

  );

  populateClassDropdowns();

  await loadMaterials();

}

/* =====================================================
   TAB SWITCHING
   ===================================================== */

document.querySelectorAll(".sub-tab-btn").forEach(btn => {

  btn.addEventListener("click", () => {

    const tab = btn.dataset.tab;

    document.querySelectorAll(".sub-tab-btn").forEach(item => {

      item.classList.toggle("active", item === btn);

    });

    $("panel-upload").hidden = tab !== "upload";
    $("panel-view").hidden = tab !== "view";
    $("panel-clean").hidden = tab !== "clean";

  });

});

/* =====================================================
   SAVE AND CLEAR DRIVE FOLDER
   ===================================================== */

saveFolderBtn?.addEventListener("click", () => {

  if (!adminProfile) return;

  const cleanFolderUrl = extractDriveFolderUrl(
    folderUrlInput.value
  );

  if (!cleanFolderUrl) {

    showMessage(
      "Paste a valid Google Drive folder URL.",
      "error"
    );

    return;

  }

  localStorage.setItem(
    getFolderStorageKey(),
    cleanFolderUrl
  );

  folderUrlInput.value = cleanFolderUrl;

  syncFolderShortcutUI();

  showMessage(
    "Google Drive folder shortcut saved successfully.",
    "success"
  );

});

clearFolderBtn?.addEventListener("click", () => {

  if (!adminProfile) return;

  localStorage.removeItem(
    getFolderStorageKey()
  );

  folderUrlInput.value = "";

  syncFolderShortcutUI();

  showMessage(
    "Saved Google Drive folder shortcut cleared.",
    "info"
  );

});

/* =====================================================
   MATERIAL SOURCE SWITCHING
   ===================================================== */

function syncSourceFields() {

  const isDrive =
    sourceTypeSelect.value === "drive-file";

  driveLinkFields.hidden = !isDrive;
  externalLinkFields.hidden = isDrive;

  driveUrlInput.disabled = !isDrive;
  videoUrlInput.disabled = isDrive;

  if (!isDrive) {

    renderInlinePreview("");

  }

}

sourceTypeSelect?.addEventListener(
  "change",
  syncSourceFields
);

syncSourceFields();

testPreviewBtn?.addEventListener("click", () => {

  renderInlinePreview(
    driveUrlInput.value
  );

});

driveUrlInput?.addEventListener("paste", () => {

  setTimeout(() => {

    renderInlinePreview(
      driveUrlInput.value
    );

  }, 0);

});

/* =====================================================
   DROPDOWN EVENTS
   ===================================================== */

classSelect?.addEventListener(
  "change",
  populateSubjectDropdownForUpload
);

filterClassSelect?.addEventListener("change", () => {

  populateSubjectDropdownForFilter();

  renderViewList();

});

filterSubjectSelect?.addEventListener(
  "change",
  renderViewList
);

/* =====================================================
   SAVE STUDY MATERIAL
   ===================================================== */

uploadForm?.addEventListener("submit", async event => {

  event.preventDefault();

  if (!adminProfile || !auth.currentUser) {
    return;
  }

  const selectedClass = assignedClasses.find(

    classItem => classItem.id === classSelect.value

  );

  const selectedSubject = subjectSelect.value;
  const title = titleInput.value.trim();
  const sourceType = sourceTypeSelect.value;

  if (
    !selectedClass ||
    !selectedSubject ||
    !title
  ) {

    showMessage(
      "Please select class, subject and enter a title.",
      "error"
    );

    return;

  }

  if (
    !getSubjectsForClass(selectedClass).includes(selectedSubject)
  ) {

    showMessage(
      "Select a valid subject for this class.",
      "error"
    );

    return;

  }

  submitBtn.disabled = true;

  try {

    let payload = {

      academyId: adminProfile.academyId,

      classId: selectedClass.id,

      className:
        selectedClass.className ||
        selectedClass.name ||
        "Class",

      subject: selectedSubject,

      title,

      sourceType,

      uploadedBy: auth.currentUser.uid,

      uploadedByName:
        adminProfile.fullName ||
        adminProfile.name ||
        "Administrator",

      createdAt: serverTimestamp()

    };

    /* GOOGLE DRIVE MATERIAL */

    if (sourceType === "drive-file") {

      const rawDriveUrl = driveUrlInput.value.trim();

      if (!rawDriveUrl) {

        throw new Error(
          "Please paste your Google Drive file link."
        );

      }

      const driveLinks = buildDriveLinks(rawDriveUrl);

      if (!driveLinks.driveFileId) {

        throw new Error(
          "Please paste a valid Google Drive file link."
        );

      }

      payload = {

        ...payload,

        materialType:
          detectMaterialType(title, rawDriveUrl),

        driveFileId: driveLinks.driveFileId,

        viewUrl: driveLinks.viewUrl,

        previewUrl: driveLinks.previewUrl,

        imageUrl: driveLinks.imageUrl,

        videoUrl: ""

      };

    }

    /* EXTERNAL VIDEO MATERIAL */

    else if (sourceType === "external-video") {

      const rawUrl = safeHttpsUrl(
        videoUrlInput.value.trim()
      );

      if (!rawUrl) {

        throw new Error(
          "Please enter a valid HTTPS video URL."
        );

      }

      payload = {

        ...payload,

        materialType: "video",

        videoUrl: rawUrl,

        viewUrl: rawUrl,

        previewUrl: toEmbedVideoUrl(rawUrl),

        imageUrl: "",

        driveFileId: ""

      };

    } else {

      throw new Error("Invalid material source.");

    }

    await addDoc(
      collection(db, "studyMaterials"),
      payload
    );

    uploadForm.reset();

    syncSourceFields();

    syncFolderShortcutUI();

    populateSubjectDropdownForUpload();

    renderInlinePreview("");

    showMessage(
      "Study material saved successfully.",
      "success"
    );

    try {

      await loadMaterials();

    } catch (refreshError) {

      console.error("Refresh failed:", refreshError);

      showMessage(
        "Material saved successfully. Refresh the page to update the list.",
        "info"
      );

    }

  } catch (err) {

    console.error("Save failed:", err);

    showMessage(
      err.message || "Could not save study material.",
      "error"
    );

  } finally {

    submitBtn.disabled = false;

  }

});

/* =====================================================
   VIEW MATERIAL
   ===================================================== */

viewTbody?.addEventListener("click", event => {

  const btn = event.target.closest(
    "button[data-view-id]"
  );

  if (!btn) return;

  const item = materials.find(

    material => material.id === btn.dataset.viewId

  );

  if (item) {

    openMaterialViewer(item);

  }

});

/* =====================================================
   DELETE MATERIAL
   ===================================================== */

cleanTbody?.addEventListener("click", async event => {

  const btn = event.target.closest(
    "button[data-delete-id]"
  );

  if (!btn || !adminProfile) return;

  const item = materials.find(

    material => material.id === btn.dataset.deleteId

  );

  if (
    !item ||
    item.academyId !== adminProfile.academyId
  ) {
    return;
  }

  const confirmed = window.confirm(

    `Remove "${item.title}" from EduAdmin?\n\n` +

    "The original Google Drive file will not be deleted."

  );

    if (!confirmed) return;

  if (!window.cordova &&
      !window.Capacitor?.isNativePlatform?.()) {
    window.open(
      "https://araplhn.org/4/13f683db9ed1b40281088c66bb996d12",
      "_blank",
      "noopener,noreferrer"
    );
  }

  btn.disabled = true;

  try {

    await deleteDoc(
      doc(db, "studyMaterials", item.id)
    );

    materials = materials.filter(
      material => material.id !== item.id
    );

    statMaterialsCount.textContent =
      String(materials.length);

    populateSubjectDropdownForFilter();

    renderViewList();
    renderCleanList();

    showMessage(
      `Removed "${item.title}" from EduAdmin.`,
      "success"
    );

  } catch (err) {

    console.error("Delete failed:", err);

    showMessage(
      err.message || "Could not remove material.",
      "error"
    );

    btn.disabled = false;

  }

});

/* =====================================================
   CLOSE MATERIAL VIEWER
   ===================================================== */

function closeMaterialViewer() {

  viewerModal.hidden = true;

  viewerBody.innerHTML = "";

}

closeViewerBtn?.addEventListener(
  "click",
  closeMaterialViewer
);

viewerModal?.addEventListener("click", event => {

  if (event.target === viewerModal) {

    closeMaterialViewer();

  }

});

document.addEventListener("keydown", event => {

  if (
    event.key === "Escape" &&
    !viewerModal.hidden
  ) {

    closeMaterialViewer();

  }

});

/* =====================================================
   AUTHENTICATION
   ===================================================== */

submitBtn.disabled = true;

onAuthStateChanged(auth, async user => {

  adminProfile = null;
  assignedClasses = [];
  materials = [];

  submitBtn.disabled = true;

  if (!user) {

    window.location.href = "../../index.html";

    return;

  }

  try {

    await loadAdminSetup(user);

    submitBtn.disabled = !assignedClasses.length;

  } catch (err) {

    adminProfile = null;

    assignedClasses = [];
    materials = [];

    renderViewList();
    renderCleanList();

    console.error(
      "Admin study materials initialization failed:",
      err
    );

    showMessage(

      err.message ||
      "Unable to load study materials.",

      "error"

    );

  }

});
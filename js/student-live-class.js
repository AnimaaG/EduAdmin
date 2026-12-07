
import { auth, db } from "./firebase-config.js";

import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

import { onAuthStateChanged } from
  "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

(() => {
  "use strict";

  let studentProfile = null;
  let studentUid = "";
  let unsubscribeLive = null;
  let jitsiApi = null;
  let currentActiveSessionId = "";
  let dismissedSessionId = "";

  let modalBackdrop = null;
  let titleEl = null;
  let metaEl = null;
  let stageEl = null;
  let joinBtn = null;
  let closeBtn = null;

  let jitsiLoading = null;
  let mountVersion = 0;

  function ensureJitsiScript() {
    if (typeof window.JitsiMeetExternalAPI === "function") {
      return Promise.resolve(true);
    }

    if (jitsiLoading) return jitsiLoading;

    jitsiLoading = new Promise(resolve => {
      const script = document.createElement("script");

      script.src = "https://meet.jit.si/external_api.js";
      script.async = true;

      let done = false;

      const finish = ok => {
        if (done) return;

        done = true;
        clearTimeout(timer);

        if (!ok) script.remove();

        resolve(ok);
      };

      const timer = setTimeout(() => finish(false), 15000);

      script.onload = () => finish(
        typeof window.JitsiMeetExternalAPI === "function"
      );

      script.onerror = () => finish(false);

      document.head.appendChild(script);

    }).finally(() => {
      jitsiLoading = null;
    });

    return jitsiLoading;
  }

  function ensureStudentLiveModal() {
    if (document.getElementById("student-live-class-modal")) return;

    const style = document.createElement("style");

    style.id = "student-live-class-styles";

    style.textContent = `
      #student-live-class-modal {
        position: fixed;
        inset: 0;
        background: rgba(15, 23, 42, 0.78);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1rem;
        z-index: 1500;
      }

      #student-live-class-modal[hidden] {
        display: none !important;
      }

      .student-live-dialog {
        width: min(1020px, 100%);
        background: #ffffff;
        border-radius: 16px;
        overflow: hidden;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
        display: flex;
        flex-direction: column;
      }

      .student-live-header {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 0.75rem;
        padding: 0.9rem 1.2rem;
        background: #0f172a;
        color: #ffffff;
      }

      .student-live-badge {
        display: inline-block;
        background: #dc2626;
        color: #ffffff;
        font-size: 0.72rem;
        font-weight: 700;
        padding: 0.2rem 0.55rem;
        border-radius: 999px;
        margin-right: 0.5rem;
        vertical-align: middle;
        text-transform: uppercase;
      }

      .student-live-actions {
        display: flex;
        gap: 0.5rem;
        align-items: center;
      }

      .student-live-join-btn {
        background: #2563eb;
        color: #ffffff;
        border: none;
        border-radius: 8px;
        padding: 0.5rem 0.9rem;
        font: inherit;
        font-size: 0.88rem;
        font-weight: 600;
        cursor: pointer;
      }

      .student-live-close-btn {
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
        border: 1px solid rgba(255, 255, 255, 0.25);
        border-radius: 8px;
        padding: 0.5rem 0.85rem;
        font: inherit;
        font-size: 0.88rem;
        font-weight: 600;
        cursor: pointer;
      }

      .student-live-stage {
        width: 100%;
        height: min(72vh, 620px);
        background: #020617;
      }

      .student-live-stage iframe {
        width: 100%;
        height: 100%;
        border: 0;
      }
    `;

    document.head.appendChild(style);

    modalBackdrop = document.createElement("div");
    modalBackdrop.id = "student-live-class-modal";
    modalBackdrop.hidden = true;

    const dialog = document.createElement("div");

    dialog.className = "student-live-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "student-live-title");

    const header = document.createElement("div");
    header.className = "student-live-header";

    const infoWrap = document.createElement("div");

    titleEl = document.createElement("strong");
    titleEl.id = "student-live-title";

    metaEl = document.createElement("div");
    metaEl.id = "student-live-meta";
    metaEl.style.fontSize = "0.82rem";
    metaEl.style.color = "#cbd5e1";
    metaEl.style.marginTop = "0.2rem";

    infoWrap.append(titleEl, metaEl);

    const actionsWrap = document.createElement("div");
    actionsWrap.className = "student-live-actions";

    joinBtn = document.createElement("button");
    joinBtn.type = "button";
    joinBtn.className = "student-live-join-btn";
    joinBtn.textContent = "Connect / Rejoin";

    joinBtn.addEventListener("click", () => {
      if (window.__eduStudentActiveSession) {
        mountClassroom(window.__eduStudentActiveSession);
      }
    });

    closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "student-live-close-btn";
    closeBtn.textContent = "Leave / Hide";

    closeBtn.addEventListener("click", () => {
      dismissedSessionId = currentActiveSessionId;
      hideStudentLiveModal();
    });

    actionsWrap.append(joinBtn, closeBtn);
    header.append(infoWrap, actionsWrap);

    stageEl = document.createElement("div");
    stageEl.className = "student-live-stage";
    stageEl.id = "student-live-stage";

    dialog.append(header, stageEl);

    modalBackdrop.appendChild(dialog);
    document.body.appendChild(modalBackdrop);
  }

  function destroyClassroomStage() {
    mountVersion++;

    if (jitsiApi) {
      try {
        jitsiApi.dispose();
      } catch (err) {
        console.warn("Student Jitsi dispose warning:", err);
      }

      jitsiApi = null;
    }

    if (stageEl) {
      stageEl.replaceChildren();
    }
  }

  function hideStudentLiveModal() {
    destroyClassroomStage();

    if (modalBackdrop) {
      modalBackdrop.hidden = true;
    }

    window.__eduStudentActiveSession = null;
  }

  function stageMessage(message, url) {
    stageEl.replaceChildren();

    const p = document.createElement("p");

    p.style.cssText = "color:white;padding:1rem;margin:0";
    p.textContent = message;

    stageEl.appendChild(p);

    if (url) {
      const link = document.createElement("a");

      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";

      link.style.cssText =
        "display:inline-block;color:white;padding:1rem;text-decoration:underline";

      link.textContent = "Open classroom in browser";

      stageEl.appendChild(link);
    }
  }

  async function mountClassroom(session) {
    ensureStudentLiveModal();
    destroyClassroomStage();

    const version = mountVersion;

    const current = () =>
      version === mountVersion && !modalBackdrop.hidden;

    let url = "";

    stageMessage("Connecting to live classroom…");

    try {
      if (
        session.mode === "jitsi" &&
        typeof session.roomName === "string" &&
        session.roomName.trim()
      ) {
        url = `https://meet.jit.si/${encodeURIComponent(session.roomName)}`;

        const loaded = await ensureJitsiScript();

        if (!current()) return;

        if (!loaded) {
          throw new Error("Meeting service could not load.");
        }

        stageEl.replaceChildren();

        const api = new window.JitsiMeetExternalAPI("meet.jit.si", {
          roomName: session.roomName,
          parentNode: stageEl,
          width: "100%",
          height: "100%",

          userInfo: {
            displayName:
              studentProfile?.fullName ||
              studentProfile?.name ||
              "Student"
          },

          configOverwrite: {
            prejoinPageEnabled: false,
            startWithAudioMuted: true,
            startWithVideoMuted: true
          }
        });

        jitsiApi = api;

        api.addListener("readyToClose", () => {
          if (!current()) return;

          dismissedSessionId = session.id;

          hideStudentLiveModal();
        });

        let joined = false;

        api.addListener("videoConferenceJoined", () => {
          joined = true;
        });

        setTimeout(() => {
          if (current() && !joined) {
            showBrowserLink(url);
          }
        }, 20000);

      } else if (
        session.mode === "youtube" &&
        /^[A-Za-z0-9_-]{11}$/.test(session.youtubeVideoId || "")
      ) {
        url = `https://www.youtube.com/watch?v=${session.youtubeVideoId}`;

        stageEl.replaceChildren();

        const iframe = document.createElement("iframe");

        iframe.src =
          `https://www.youtube.com/embed/${session.youtubeVideoId}?autoplay=1&rel=0`;

        iframe.allow =
          "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";

        iframe.allowFullscreen = true;
        iframe.referrerPolicy = "strict-origin-when-cross-origin";
        iframe.title = "YouTube live classroom";

        stageEl.appendChild(iframe);

        showBrowserLink(url);

      } else {
        throw new Error(
          "Meeting details are missing or invalid. Ask your teacher to restart the class."
        );
      }

    } catch (error) {
      if (!current()) return;

      console.error("Student classroom error:", error);

      destroyClassroomStage();

      stageMessage(
        `${error.message} Click Connect / Rejoin to retry.`,
        url
      );
    }
  }

  function showBrowserLink(url) {
    if (stageEl.querySelector(".student-browser-link")) return;

    const link = document.createElement("a");

    link.className = "student-browser-link";
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";

    link.textContent = "Cannot connect? Open in browser";

    link.style.cssText =
      "display:block;background:#0f172a;color:white;padding:8px;text-align:center;font-size:13px";

    const frame = stageEl.querySelector("iframe");

    if (frame) {
      frame.style.height = "calc(100% - 40px)";
    }

    stageEl.appendChild(link);
  }

  function openStudentLiveModal(session) {
    ensureStudentLiveModal();

    const badge = document.createElement("span");

    badge.className = "student-live-badge";
    badge.textContent = "LIVE";

    titleEl.replaceChildren(
      badge,
      document.createTextNode(
        `${session.subject || "Live Class"} — ${session.className || "Class"}`
      )
    );

    metaEl.textContent =
      `Teacher: ${session.teacherName || "Teacher"} • ${session.startTime || ""} – ${session.endTime || ""}`;

    window.__eduStudentActiveSession = session;

    modalBackdrop.hidden = false;

    mountClassroom(session);
  }

  window.openStudentLiveClassModal = (session) => {
    currentActiveSessionId = session.id;
    dismissedSessionId = "";

    openStudentLiveModal(session);
  };

  function isStudentEnrolledInSession(session) {
    if (!studentProfile) return false;

    const studentClassId = studentProfile.classId || "";

    const studentClassIds = Array.isArray(studentProfile.classIds)
      ? studentProfile.classIds
      : [];

    const studentClassName = String(
      studentProfile.className || ""
    ).trim().toLowerCase();

    const sessionClassId = session.classId || "";

    const sessionClassName = String(
      session.className || ""
    ).trim().toLowerCase();

    if (
      studentClassId &&
      sessionClassId &&
      studentClassId === sessionClassId
    ) {
      return true;
    }

    if (
      sessionClassId &&
      studentClassIds.includes(sessionClassId)
    ) {
      return true;
    }

    if (
      studentClassName &&
      sessionClassName &&
      studentClassName === sessionClassName
    ) {
      return true;
    }

    return false;
  }

  function startLiveListener(academyId) {
    if (unsubscribeLive) {
      unsubscribeLive();
      unsubscribeLive = null;
    }

    const q = query(
      collection(db, "liveClasses"),
      where("academyId", "==", academyId),
      where("status", "==", "live")
    );

    unsubscribeLive = onSnapshot(
      q,

      (snapshot) => {
        const matchingSessions = snapshot.docs
          .map((d) => ({
            id: d.id,
            ...d.data()
          }))
          .filter(isStudentEnrolledInSession);

        if (!matchingSessions.length) {
          if (currentActiveSessionId) {
            currentActiveSessionId = "";
            dismissedSessionId = "";

            hideStudentLiveModal();
          }

          return;
        }

        // Keep the manually selected classroom open.
        // Never automatically switch to another session.

        if (
          currentActiveSessionId &&
          !matchingSessions.some(
            s => s.id === currentActiveSessionId
          )
        ) {
          currentActiveSessionId = "";

          hideStudentLiveModal();
        }
      },

      (err) => {
        console.warn(
          "Student live class listener skipped:",
          err.code || err.message
        );
      }
    );
  }

  onAuthStateChanged(auth, async (user) => {
    if (unsubscribeLive) {
      unsubscribeLive();
      unsubscribeLive = null;
    }

    currentActiveSessionId = "";
    studentProfile = null;

    hideStudentLiveModal();

    if (!user) return;

    try {
      const snap = await getDoc(
        doc(db, "users", user.uid)
      );

      if (!snap.exists()) return;

      const profile = snap.data();

      if (
        profile.role !== "student" ||
        profile.isActive !== true ||
        !profile.academyId
      ) {
        return;
      }

      studentUid = user.uid;
      studentProfile = profile;

      startLiveListener(profile.academyId);

    } catch (err) {
      console.warn(
        "Student live class init skipped:",
        err.code || err.message
      );
    }
  });
})();

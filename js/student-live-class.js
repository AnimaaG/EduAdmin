
(() => {
  "use strict";

  let modalBackdrop = null;
  let titleEl = null;
  let metaEl = null;
  let stageEl = null;
  let externalLink = null;
  let currentSession = null;

  const providerNames = {
    jitsi: "Jitsi Meet",
    zoom: "Zoom Meeting",
    meet: "Google Meet",
    youtube: "YouTube Live"
  };

  function validateMeetingUrl(input, mode) {
    try {
      const url = new URL(String(input || "").trim());

      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.port
      ) {
        return "";
      }

      const host = url.hostname.toLowerCase();

      if (
        mode === "jitsi" &&
        host === "meet.jit.si" &&
        /^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)
      ) {
        return url.href;
      }

      if (
        mode === "zoom" &&
        (host === "zoom.us" ||
          host.endsWith(".zoom.us")) &&
        /^\/(?:j|my|wc)\//.test(url.pathname)
      ) {
        return url.href;
      }

      if (
        mode === "meet" &&
        host === "meet.google.com" &&
        /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(url.pathname)
      ) {
        return url.href;
      }

      return "";

    } catch {
      return "";
    }
  }

  function getMeetingUrl(session) {
    if (!session) return "";

    if (session.mode === "jitsi") {
      const savedUrl = validateMeetingUrl(
        session.meetingUrl,
        "jitsi"
      );

      if (savedUrl) return savedUrl;

      if (session.roomName) {
        return validateMeetingUrl(
          `https://meet.jit.si/${encodeURIComponent(session.roomName)}`,
          "jitsi"
        );
      }
    }

    if (["zoom", "meet"].includes(session.mode)) {
      return validateMeetingUrl(
        session.meetingUrl,
        session.mode
      );
    }

    if (
      session.mode === "youtube" &&
      /^[A-Za-z0-9_-]{11}$/.test(session.youtubeVideoId || "")
    ) {
      return `https://www.youtube.com/watch?v=${session.youtubeVideoId}`;
    }

    return "";
  }

  function ensureStudentLiveModal() {
    if (modalBackdrop) return;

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
        box-sizing: border-box;
      }

      #student-live-class-modal[hidden] {
        display: none !important;
      }

      .student-live-dialog {
        width: min(1020px, 100%);
        max-height: 94vh;
        background: #ffffff;
        border-radius: 16px;
        overflow: auto;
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
        padding: 0.25rem 0.55rem;
        border-radius: 999px;
        margin-right: 0.5rem;
        text-transform: uppercase;
      }

      .student-live-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        align-items: center;
      }

      .student-live-browser-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: #2563eb;
        color: #ffffff;
        border: none;
        border-radius: 8px;
        padding: 0.6rem 0.9rem;
        font: inherit;
        font-size: 0.88rem;
        font-weight: 600;
        text-decoration: none;
        cursor: pointer;
      }

      .student-live-browser-btn[hidden] {
        display: none !important;
      }

      .student-live-close-btn {
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
        border: 1px solid rgba(255, 255, 255, 0.25);
        border-radius: 8px;
        padding: 0.6rem 0.85rem;
        font: inherit;
        font-size: 0.88rem;
        font-weight: 600;
        cursor: pointer;
      }

      .student-live-stage {
        width: 100%;
        background: #ffffff;
      }

      .student-live-stage.youtube-stage {
        height: min(72vh, 620px);
        background: #020617;
      }

      .student-live-stage iframe {
        display: block;
        width: 100%;
        height: 100%;
        border: 0;
      }

      .student-external-meeting {
        padding: 2rem 1rem;
        text-align: center;
        color: #334155;
      }

      .student-external-meeting h2 {
        color: #0f172a;
        margin: 0 0 0.8rem;
      }

      .student-external-meeting p {
        max-width: 620px;
        margin: 0.75rem auto;
        line-height: 1.6;
      }

      .student-external-meeting .student-live-browser-btn {
        margin: 1rem auto;
      }

      @media (max-width: 600px) {
        #student-live-class-modal {
          padding: 0.5rem;
        }

        .student-live-header {
          padding: 0.8rem;
        }

        .student-live-actions {
          width: 100%;
        }

        .student-live-stage.youtube-stage {
          height: 55vh;
        }

        .student-external-meeting {
          padding: 1.5rem 0.8rem;
        }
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
    dialog.setAttribute(
      "aria-labelledby",
      "student-live-title"
    );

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

    externalLink = document.createElement("a");

    externalLink.className = "student-live-browser-btn";
    externalLink.target = "_blank";
    externalLink.rel = "noopener noreferrer";
    externalLink.textContent = "Open in Browser";
    externalLink.hidden = true;

    const closeBtn = document.createElement("button");

    closeBtn.type = "button";
    closeBtn.className = "student-live-close-btn";
    closeBtn.textContent = "Close / Return";

    closeBtn.addEventListener(
      "click",
      hideStudentLiveModal
    );

    actionsWrap.append(externalLink, closeBtn);
    header.append(infoWrap, actionsWrap);

    stageEl = document.createElement("div");

    stageEl.className = "student-live-stage";
    stageEl.id = "student-live-stage";

    dialog.append(header, stageEl);

    modalBackdrop.appendChild(dialog);
    document.body.appendChild(modalBackdrop);
  }

  function destroyClassroomStage() {
    if (stageEl) {
      stageEl.replaceChildren();
      stageEl.className = "student-live-stage";
    }

    if (externalLink) {
      externalLink.removeAttribute("href");
      externalLink.hidden = true;
    }
  }

  function hideStudentLiveModal() {
    destroyClassroomStage();

    if (modalBackdrop) {
      modalBackdrop.hidden = true;
    }

    currentSession = null;

    window.__eduStudentActiveSession = null;
  }

  function showStageError(message) {
    const panel = document.createElement("div");

    panel.className = "student-external-meeting";

    const p = document.createElement("p");

    p.textContent = message;

    panel.appendChild(p);
    stageEl.appendChild(panel);
  }

  function renderExternalClassroom(session, url) {
    const provider =
      providerNames[session.mode] || "Online Meeting";

    const panel = document.createElement("div");

    panel.className = "student-external-meeting";

    const title = document.createElement("h2");

    title.textContent = provider;

    const message = document.createElement("p");

    message.textContent =
      "Your live classroom opens on the meeting " +
      "platform in an external browser.";

    const instructions = document.createElement("p");

    instructions.textContent =
      "If the meeting did not open automatically, " +
      "click the button below. Allow microphone " +
      "and camera access when requested.";

    const joinLink = document.createElement("a");

    joinLink.href = url;
    joinLink.target = "_blank";
    joinLink.rel = "noopener noreferrer";
    joinLink.className = "student-live-browser-btn";
    joinLink.textContent = `Join ${provider}`;

    const note = document.createElement("p");

    note.textContent =
      "If the teacher has not started the meeting " +
      "yet, wait for the host to admit you.";

    panel.append(
      title,
      message,
      instructions,
      joinLink,
      note
    );

    stageEl.appendChild(panel);

    // Direct external navigation during the Join button click.
    window.open(
      url,
      "_blank",
      "noopener,noreferrer"
    );
  }

  function renderYouTubeClassroom(session) {
    stageEl.classList.add("youtube-stage");

    const iframe = document.createElement("iframe");

    iframe.src =
      `https://www.youtube.com/embed/${session.youtubeVideoId}` +
      "?autoplay=1&rel=0";

    iframe.allow =
      "accelerometer; autoplay; clipboard-write; " +
      "encrypted-media; gyroscope; picture-in-picture";

    iframe.allowFullscreen = true;

    iframe.referrerPolicy =
      "strict-origin-when-cross-origin";

    iframe.title = "YouTube Live Classroom";

    stageEl.appendChild(iframe);
  }

  function openStudentLiveModal(session) {
    if (!session || session.status !== "live") {
      return;
    }

    ensureStudentLiveModal();

    destroyClassroomStage();

    currentSession = session;

    window.__eduStudentActiveSession = session;

    const badge = document.createElement("span");

    badge.className = "student-live-badge";
    badge.textContent = "LIVE";

    titleEl.replaceChildren(
      badge,
      document.createTextNode(
        `${session.subject || "Live Class"} — ` +
        `${session.className || "Class"}`
      )
    );

    const provider =
      providerNames[session.mode] || "Online Classroom";

    metaEl.textContent =
      `Teacher: ${session.teacherName || "Teacher"} • ` +
      `${provider} • ` +
      `${session.startTime || ""} – ${session.endTime || ""}`;

    modalBackdrop.hidden = false;

    const url = getMeetingUrl(session);

    if (!url) {
      showStageError(
        "Meeting details are missing or invalid. " +
        "Ask your teacher to restart the class."
      );

      return;
    }

    externalLink.href = url;
    externalLink.hidden = false;

    if (session.mode === "youtube") {
      renderYouTubeClassroom(session);

    } else {
      renderExternalClassroom(session, url);
    }
  }

  window.openStudentLiveClassModal = session => {
    openStudentLiveModal(session);
  };

  window.closeStudentLiveClassModal = () => {
    hideStudentLiveModal();
  };

  // The existing student page supplies synchronized Firestore sessions.
  // This avoids a second duplicate Firestore listener.

  window.syncStudentLiveSessions = sessions => {
    if (!currentSession) return;

    const activeSession = Array.isArray(sessions)
      ? sessions.find(
          session =>
            session.id === currentSession.id &&
            session.status === "live"
        )
      : null;

    if (!activeSession) {
      hideStudentLiveModal();

      return;
    }

    const oldUrl = getMeetingUrl(currentSession);
    const newUrl = getMeetingUrl(activeSession);

    if (
      currentSession.mode !== activeSession.mode ||
      oldUrl !== newUrl
    ) {
      // Require a fresh user click if the teacher changes the meeting.
      hideStudentLiveModal();

      return;
    }

    currentSession = activeSession;

    window.__eduStudentActiveSession = activeSession;
  };
})();


import { auth, db } from "./firebase-config.js";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

import { onAuthStateChanged } from
  "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  let academyId = "";
  let teacherUid = "";
  let teacherName = "";

  let todaySchedules = [];
  let liveSessionsMap = new Map();
  let selectedSchedule = null;
  let selectedMode = "jitsi";
  let activeLiveSessionId = "";
  let unsubscribeLive = null;
  let startingClass = false;

  const messageEl = $("online-class-message");
  const gridEl = $("todays-schedules-grid");
  const startModal = $("start-class-modal");
  const activeModal = $("active-live-modal");
  const stageEl = $("live-stage-container");

  const providerNames = {
    jitsi: "Jitsi Meet",
    zoom: "Zoom Meeting",
    meet: "Google Meet",
    youtube: "YouTube Live"
  };

  function getTodayLocalStr() {
    const now = new Date();

    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");

    return `${y}-${m}-${d}`;
  }

  function showMessage(text, type = "info") {
    if (!messageEl) return;

    messageEl.textContent = text;
    messageEl.className = `form-message ${type}`;
    messageEl.hidden = false;
  }

  function showSetupError(text) {
    const el = $("setup-error");

    if (!el) return;

    el.textContent = text;
    el.hidden = !text;
  }

  function extractYouTubeId(input) {
    const raw = String(input || "").trim();

    if (/^[A-Za-z0-9_-]{11}$/.test(raw)) {
      return raw;
    }

    try {
      const url = new URL(raw);
      const host = url.hostname.toLowerCase();

      let id = "";

      if (host === "youtu.be") {
        id = url.pathname.split("/").filter(Boolean)[0];
      } else if (
        host === "youtube.com" ||
        host.endsWith(".youtube.com")
      ) {
        id = url.searchParams.get("v") || "";

        if (!id) {
          const parts = url.pathname.split("/").filter(Boolean);

          if (["live", "embed", "shorts"].includes(parts[0])) {
            id = parts[1] || "";
          }
        }
      }

      return /^[A-Za-z0-9_-]{11}$/.test(id || "")
        ? id
        : "";

    } catch {
      return "";
    }
  }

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

      if (
        mode === "jitsi" &&
        host === "meet.jit.si" &&
        /^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)
      ) {
        return url.href;
      }

      return "";

    } catch {
      return "";
    }
  }

  function getMeetingUrl(session) {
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

  function createRoomName() {
    const randomBytes = new Uint8Array(24);

    crypto.getRandomValues(randomBytes);

    const token = Array.from(randomBytes)
      .map(byte => byte.toString(16).padStart(2, "0"))
      .join("");

    return `EduAdmin_${token}`;
  }

  function openExternalMeeting(url) {
    if (!url) return;

    window.open(
      url,
      "_blank",
      "noopener,noreferrer"
    );
  }

  function setSetupMode(mode) {
    selectedMode = mode;

    ["jitsi", "zoom", "meet", "youtube"].forEach(item => {
      $("mode-btn-" + item)?.classList.toggle(
        "active",
        mode === item
      );

      const panel = $(item + "-mode-fields");

      if (panel) {
        panel.hidden = mode !== item;
      }
    });

    showSetupError("");
  }

  function openStartModal(schedule) {
    selectedSchedule = schedule;

    setSetupMode("jitsi");

    [
      "zoom-meeting-url",
      "meet-meeting-url",
      "youtube-live-url"
    ].forEach(id => {
      if ($(id)) $(id).value = "";
    });

    if ($("setup-modal-subtitle")) {
      $("setup-modal-subtitle").textContent =
        `${schedule.className || "Class"} • ` +
        `${schedule.subject || "Subject"} ` +
        `(${schedule.startTime || ""} - ${schedule.endTime || ""})`;
    }

    if (startModal) {
      startModal.hidden = false;
    }
  }

  function closeStartModal() {
    if (startingClass) return;

    selectedSchedule = null;

    if (startModal) {
      startModal.hidden = true;
    }
  }

  function destroyStage() {
    if (stageEl) {
      stageEl.replaceChildren();
    }
  }

  function createExternalLink(url, label) {
    const link = document.createElement("a");

    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.className = "btn btn-primary";
    link.textContent = label;

    return link;
  }

  function openLiveStage(session, launchExternal = true) {
    if (!activeModal || !stageEl) return;

    destroyStage();

    activeLiveSessionId =
      session.id || session.scheduleId;

    const provider =
      providerNames[session.mode] || "Online Meeting";

    const meetingUrl = getMeetingUrl(session);

    if ($("active-live-title")) {
      $("active-live-title").textContent =
        `${session.subject || "Subject"} — ` +
        `${session.className || "Class"}`;
    }

    if ($("active-live-meta")) {
      $("active-live-meta").textContent =
        session.mode === "youtube"
          ? "YouTube Live • Broadcasting to students"
          : `${provider} • External interactive classroom`;
    }

    activeModal.hidden = false;

    if (!meetingUrl) {
      const error = document.createElement("p");

      error.textContent =
        "Meeting URL is missing or invalid. End this class and start again.";

      error.style.padding = "1rem";

      stageEl.appendChild(error);

      return;
    }

    if (session.mode === "youtube") {
      const iframe = document.createElement("iframe");

      iframe.src =
        `https://www.youtube.com/embed/${session.youtubeVideoId}` +
        "?autoplay=1&rel=0";

      iframe.allow =
        "accelerometer; autoplay; clipboard-write; " +
        "encrypted-media; gyroscope; picture-in-picture";

      iframe.allowFullscreen = true;
      iframe.referrerPolicy = "strict-origin-when-cross-origin";
      iframe.title = "YouTube Live Classroom";

      iframe.className = "youtube-live-frame";

      stageEl.append(
        iframe,
        createExternalLink(
          meetingUrl,
          "Open YouTube in Browser"
        )
      );

      return;
    }

    const panel = document.createElement("div");
    panel.className = "external-meeting-panel";

    const title = document.createElement("h2");
    title.textContent = provider;

    const description = document.createElement("p");

    description.textContent =
      "Your class is marked LIVE in EduAdmin. " +
      "Conduct your meeting in the external browser.";

    const note = document.createElement("p");

    note.textContent =
      "If the meeting did not open automatically, " +
      "use the button below. Sign in to the meeting " +
      "platform if required.";

    const link = createExternalLink(
      meetingUrl,
      `Open ${provider} in Browser`
    );

    const endNote = document.createElement("p");

    endNote.className = "external-meeting-note";

    endNote.textContent =
      "After teaching, end the meeting on the meeting " +
      "platform and then end the class in EduAdmin.";

    panel.append(
      title,
      description,
      note,
      link,
      endNote
    );

    stageEl.appendChild(panel);

    if (launchExternal) {
      openExternalMeeting(meetingUrl);
    }
  }

  async function startLiveClass() {
    if (!selectedSchedule || startingClass) return;

    showSetupError("");

    const schedule = selectedSchedule;
    const mode = selectedMode;

    let roomName = "";
    let meetingUrl = "";
    let youtubeVideoId = "";

    if (mode === "jitsi") {
      roomName = createRoomName();

      meetingUrl =
        `https://meet.jit.si/${roomName}`;

    } else if (mode === "zoom") {
      meetingUrl = validateMeetingUrl(
        $("zoom-meeting-url")?.value,
        "zoom"
      );

      if (!meetingUrl) {
        showSetupError(
          "Enter a valid Zoom participant meeting URL."
        );

        return;
      }

    } else if (mode === "meet") {
      meetingUrl = validateMeetingUrl(
        $("meet-meeting-url")?.value,
        "meet"
      );

      if (!meetingUrl) {
        showSetupError(
          "Enter a valid Google Meet meeting URL."
        );

        return;
      }

    } else if (mode === "youtube") {
      youtubeVideoId = extractYouTubeId(
        $("youtube-live-url")?.value
      );

      if (!youtubeVideoId) {
        showSetupError(
          "Enter a valid YouTube Live URL or Video ID."
        );

        return;
      }

    } else {
      showSetupError("Select a valid meeting platform.");
      return;
    }

    startingClass = true;

    const confirmBtn = $("confirm-start-class");

    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Starting...";
    }

    let meetingWindow = null;

    // Open the tab during the user's click event.
    // This reduces browser popup blocking after Firebase writes.
    if (mode !== "youtube") {
      try {
        meetingWindow = window.open("about:blank", "_blank");

        if (meetingWindow) {
          meetingWindow.opener = null;
        }
      } catch {
        meetingWindow = null;
      }
    }

    const sessionPayload = {
      id: schedule.id,
      academyId,
      scheduleId: schedule.id,
      classId: schedule.classId,
      className: schedule.className || "Class",
      subject: schedule.subject || "Subject",
      title: schedule.subject || "Online Class",
      teacherId: teacherUid,
      teacherName,
      date: schedule.date,
      startTime: schedule.startTime || "",
      endTime: schedule.endTime || "",
      mode,
      roomName,
      meetingUrl,
      youtubeVideoId,
      status: "live",
      startedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };

    try {
      await setDoc(
        doc(db, "liveClasses", schedule.id),
        sessionPayload
      );

      selectedSchedule = null;

      if (startModal) {
        startModal.hidden = true;
      }

      openLiveStage(sessionPayload, false);

      if (
        meetingWindow &&
        !meetingWindow.closed &&
        meetingUrl
      ) {
        try {
          meetingWindow.location.replace(meetingUrl);
        } catch {
          meetingWindow.close();
        }
      }

      showMessage(
        "Online class is now LIVE. Enrolled students can join.",
        "success"
      );

    } catch (error) {
      if (meetingWindow && !meetingWindow.closed) {
        meetingWindow.close();
      }

      console.error("Failed to start live class:", error);

      showSetupError(
        error.code === "permission-denied"
          ? "Firestore denied starting the class. Check liveClasses security rules."
          : "Could not start the online class. Try again."
      );

    } finally {
      startingClass = false;

      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = "Go Live Now";
      }
    }
  }

  async function endLiveClass(sessionId) {
    const targetId =
      sessionId || activeLiveSessionId;

    if (!targetId) return;

    const confirmed = window.confirm(
      "End this class in EduAdmin? " +
      "External meetings must also be ended on their respective platform."
    );

    if (!confirmed) return;

    try {
      await updateDoc(
        doc(db, "liveClasses", targetId),
        {
          status: "ended",
          endedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        }
      );

      if (activeLiveSessionId === targetId) {
        destroyStage();

        if (activeModal) {
          activeModal.hidden = true;
        }

        activeLiveSessionId = "";
      }

      showMessage(
        "Online class ended in EduAdmin.",
        "info"
      );

    } catch (error) {
      console.error("Failed to end live class:", error);

      showMessage(
        "Could not end the live class.",
        "error"
      );
    }
  }

  function renderSchedules() {
    if (!gridEl) return;

    gridEl.replaceChildren();

    if (!todaySchedules.length) {
      const empty = document.createElement("p");

      empty.textContent =
        "No classes scheduled for you today.";

      gridEl.appendChild(empty);

      return;
    }

    todaySchedules.forEach(sched => {
      const liveSession = liveSessionsMap.get(sched.id);

      const isLive =
        liveSession && liveSession.status === "live";

      const card = document.createElement("article");

      card.className =
        `live-schedule-card${isLive ? " is-live" : ""}`;

      const topRow = document.createElement("div");
      topRow.className = "card-top-row";

      const title = document.createElement("h3");
      title.style.margin = "0";
      title.textContent = sched.subject || "Class";

      const badge = document.createElement("span");

      badge.className =
        `status-pill ${isLive ? "live" : "scheduled"}`;

      badge.textContent =
        isLive ? "LIVE NOW" : "Scheduled";

      topRow.append(title, badge);

      const meta = document.createElement("p");

      meta.style.margin = "0";
      meta.style.color = "#475569";
      meta.style.fontSize = "0.9rem";

      meta.textContent =
        `Class: ${sched.className || "—"} • ` +
        `Time: ${sched.startTime || "—"} – ` +
        `${sched.endTime || "—"}`;

      const actions = document.createElement("div");

      actions.className = "schedule-actions";

      if (isLive) {
        const provider = document.createElement("p");

        provider.style.margin = "0";
        provider.style.fontSize = "0.85rem";

        provider.textContent =
          `Platform: ${providerNames[liveSession.mode] || "Online Meeting"}`;

        card.append(topRow, meta, provider);

        const reopenBtn = document.createElement("button");

        reopenBtn.type = "button";
        reopenBtn.className = "btn btn-primary";

        reopenBtn.textContent =
          liveSession.mode === "youtube"
            ? "Open Live Stream"
            : "Open Meeting";

        reopenBtn.addEventListener("click", () => {
          openLiveStage(liveSession);
        });

        const endBtn = document.createElement("button");

        endBtn.type = "button";
        endBtn.className = "btn-danger";
        endBtn.textContent = "End Class";

        endBtn.addEventListener("click", () => {
          endLiveClass(sched.id);
        });

        actions.append(reopenBtn, endBtn);

      } else {
        card.append(topRow, meta);

        const startBtn = document.createElement("button");

        startBtn.type = "button";
        startBtn.className = "btn btn-primary";
        startBtn.textContent = "Start Online Class";

        startBtn.addEventListener("click", () => {
          openStartModal(sched);
        });

        actions.appendChild(startBtn);
      }

      card.appendChild(actions);
      gridEl.appendChild(card);
    });
  }

  async function loadTodaysSchedules(todayStr) {
    const q = query(
      collection(db, "classes"),
      where("academyId", "==", academyId),
      where("status", "==", "active")
    );

    const snapshot = await getDocs(q);
    const extracted = [];

    snapshot.docs.forEach(classDoc => {
      const classData = classDoc.data();

      const subjects = Array.isArray(classData.subjects)
        ? classData.subjects
        : [];

      subjects.forEach((subj, subjIdx) => {
        if (subj.teacherId !== teacherUid) return;

        const sessions = Array.isArray(subj.sessions)
          ? subj.sessions
          : [];

        sessions.forEach((sess, sessIdx) => {
          if (!sess || sess.date !== todayStr) return;

          extracted.push({
            id: `${classDoc.id}__${subjIdx}__${sessIdx}`,
            classId: classDoc.id,
            className: classData.className || "Class",
            subject: subj.subjectName || subj.name || "Subject",
            date: sess.date,
            day: sess.day || "",
            startTime: sess.startTime || "",
            endTime: sess.endTime || ""
          });
        });
      });
    });

    todaySchedules = extracted.sort((a, b) =>
      String(a.startTime || "").localeCompare(
        String(b.startTime || "")
      )
    );

    renderSchedules();
  }

  function subscribeLiveSessions(todayStr) {
    if (unsubscribeLive) {
      unsubscribeLive();
    }

    const q = query(
      collection(db, "liveClasses"),
      where("academyId", "==", academyId),
      where("teacherId", "==", teacherUid),
      where("date", "==", todayStr)
    );

    unsubscribeLive = onSnapshot(
      q,

      snapshot => {
        liveSessionsMap.clear();

        snapshot.docs.forEach(docSnap => {
          liveSessionsMap.set(
            docSnap.id,
            {
              ...docSnap.data(),
              id: docSnap.id
            }
          );
        });

        if (activeLiveSessionId) {
          const active =
            liveSessionsMap.get(activeLiveSessionId);

          if (!active || active.status !== "live") {
            destroyStage();

            if (activeModal) {
              activeModal.hidden = true;
            }

            activeLiveSessionId = "";
          }
        }

        renderSchedules();
      },

      error => {
        console.error("Live class sync failed:", error);

        showMessage(
          "Could not synchronize live classes.",
          "error"
        );
      }
    );
  }

  ["jitsi", "zoom", "meet", "youtube"].forEach(mode => {
    $("mode-btn-" + mode)?.addEventListener(
      "click",
      () => setSetupMode(mode)
    );
  });

  $("cancel-start-modal")?.addEventListener(
    "click",
    closeStartModal
  );

  $("confirm-start-class")?.addEventListener(
    "click",
    startLiveClass
  );

  $("minimize-live-modal")?.addEventListener(
    "click",
    () => {
      if (activeModal) activeModal.hidden = true;
    }
  );

  $("end-live-class-btn")?.addEventListener(
    "click",
    () => endLiveClass()
  );

  onAuthStateChanged(auth, async user => {
    if (unsubscribeLive) {
      unsubscribeLive();
      unsubscribeLive = null;
    }

    academyId = "";
    teacherUid = "";
    teacherName = "";
    todaySchedules = [];
    liveSessionsMap.clear();

    activeLiveSessionId = "";
    selectedSchedule = null;

    destroyStage();

    if (startModal) startModal.hidden = true;
    if (activeModal) activeModal.hidden = true;

    renderSchedules();

    if (!user) {
      showMessage(
        "Sign in as an active teacher to manage online classes.",
        "error"
      );

      return;
    }

    try {
      const profileSnap = await getDoc(
        doc(db, "users", user.uid)
      );

      if (!profileSnap.exists()) {
        throw new Error("Teacher profile not found.");
      }

      const profile = profileSnap.data();

      if (
        profile.role !== "teacher" ||
        profile.isActive !== true ||
        !profile.academyId
      ) {
        throw new Error(
          "An active teacher account is required."
        );
      }

      teacherUid = user.uid;
      academyId = profile.academyId;

      teacherName =
        profile.fullName ||
        profile.name ||
        user.email ||
        "Teacher";

      const todayStr = getTodayLocalStr();

      if ($("today-date-label")) {
        $("today-date-label").textContent = todayStr;
      }

      await loadTodaysSchedules(todayStr);

      subscribeLiveSessions(todayStr);

    } catch (error) {
      console.error("Online classes init failed:", error);

      showMessage(
        error.message || "Could not load today's online classes.",
        "error"
      );
    }
  });
})();

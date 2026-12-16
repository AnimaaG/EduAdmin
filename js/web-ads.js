/**
 * EduAdmin — Centralized Responsive Web Ads Controller
 *
 * Desktop:
 * Preserve existing advertisement placements.
 *
 * Mobile:
 * Relocate advertisements into top and bottom zones.
 * Use suitable unused advertisement units.
 *
 * No automatic advertisement refresh or rotation.
 */

(() => {
  "use strict";

  // ==========================================
  // NATIVE APPLICATION PROTECTION
  // ==========================================

  const isNativeWrapper =
    Boolean(window.cordova) ||
    Boolean(window.Capacitor?.isNativePlatform?.());

  if (isNativeWrapper) return;

  const MOBILE_BREAKPOINT = 850;

// ==========================================
// SMARTLINK ADVERTISEMENT CONFIGURATION
// ==========================================

const SMARTLINK_CONFIG = {
  enabled: true,
  url: "https://araplhn.org/4/13f683db9ed1b40281088c66bb996d12"
};

// ==========================================
// SELECTIVE SMARTLINK BUTTON HANDLER
// ==========================================

document.addEventListener("click", (event) => {

  if (!SMARTLINK_CONFIG.enabled) return;

  const button = event.target.closest(
    "button[data-ad-smartlink]"
  );

  if (!button || button.disabled) return;

  if (button.dataset.adSmartlink !== "true") return;

  event.preventDefault();

  window.open(
    SMARTLINK_CONFIG.url,
    "_blank",
    "noopener,noreferrer"
  );

});

  // ==========================================
  // ADSTERRA CONFIGURATION
  // ==========================================

  const AD_CONFIG = {

    native: {
      type: "native",
      containerId: "container-00cb086ca2507b64109b8345b75750f3",
      src: "https://bauval.org/21/00cb086ca2507b64109b8345b75750f3"
    },

    banner320: {
      type: "banner",
      key: "c55f46f747823f8534f6dd9c28d121e4",
      format: "iframe",
      height: 50,
      width: 320,
      src: "https://bauval.org/22/c55f46f747823f8534f6dd9c28d121e4"
    },

    banner728: {
      type: "banner",
      key: "231050eeed07ce5e7ac15b388eaa68a6",
      format: "iframe",
      height: 90,
      width: 728,
      src: "https://bauval.org/22/231050eeed07ce5e7ac15b388eaa68a6"
    },

    banner300: {
      type: "banner",
      key: "164236ae4d2f91e9413afdb418c93fa7",
      format: "iframe",
      height: 250,
      width: 300,
      src: "https://bauval.org/22/164236ae4d2f91e9413afdb418c93fa7"
    },

    banner468: {
      type: "banner",
      key: "20deddc2c273c54f7f261a1977f9fdf2",
      format: "iframe",
      height: 60,
      width: 468,
      src: "https://bauval.org/22/20deddc2c273c54f7f261a1977f9fdf2"
    },

    banner160300: {
      type: "banner",
      key: "503957ebbc8faa38f65f80cf7e2df89d",
      format: "iframe",
      height: 300,
      width: 160,
      src: "https://bauval.org/22/503957ebbc8faa38f65f80cf7e2df89d"
    },

    banner160600: {
      type: "banner",
      key: "2b899df40c97066231841f71f54edb74",
      format: "iframe",
      height: 600,
      width: 160,
      src: "https://bauval.org/22/2b899df40c97066231841f71f54edb74"
    }
  };

  // ==========================================
  // EXISTING HTML AD TYPE MAPPING
  // ==========================================

  const AD_TYPES = {

    "native": "native",

    "header-banner-320": "banner320",
    "bottom-right-320": "banner320",
    "banner-320": "banner320",

    "top-banner-728": "banner728",
    "banner-728": "banner728",

    "bottom-left-300": "banner300",
    "banner-300": "banner300",

    "banner-468": "banner468",
    "banner-160-300": "banner160300",
    "banner-160-600": "banner160600"
  };

  // ==========================================
  // MOBILE ALTERNATIVE AD UNITS
  // ==========================================

  const MOBILE_FALLBACKS = {

    banner320: [
      "banner300",
      "banner160300",
      "banner160600"
    ],

    banner728: [
      "banner468",
      "banner320",
      "banner300",
      "banner160300",
      "banner160600"
    ],

    banner468: [
      "banner320",
      "banner300",
      "banner160300",
      "banner160600"
    ],

    banner300: [
      "banner320",
      "banner160300",
      "banner160600"
    ],

    banner160300: [
      "banner300",
      "banner320",
      "banner160600"
    ],

    banner160600: [
      "banner160300",
      "banner300",
      "banner320"
    ],

    native: []
  };

  // ==========================================
  // CONTROLLER STATE
  // ==========================================

  const loadedAdUnits = new Set();

  const bannerQueue = [];

  let isProcessingQueue = false;

  let pageInitialized = false;

  let mobileLayout = false;

  let resizeTimer = null;

  // ==========================================
  // SCREEN HELPERS
  // ==========================================

  function isMobileScreen() {

    return (
      document.documentElement.clientWidth <=
      MOBILE_BREAKPOINT
    );
  }

  function horizontalExtras(element) {

    const style = getComputedStyle(element);

    return [
      "paddingLeft",
      "paddingRight",
      "borderLeftWidth",
      "borderRightWidth"
    ].reduce((total, property) => {

      return total +
        (parseFloat(style[property]) || 0);

    }, 0);
  }

  function availableWidth(element) {

    if (!element) return 0;

    const style = getComputedStyle(element);

    const padding =
      (parseFloat(style.paddingLeft) || 0) +
      (parseFloat(style.paddingRight) || 0);

    return Math.max(
      0,
      element.clientWidth - padding
    );
  }

  function getSlotWidth(slot) {

    const viewport =
      document.documentElement.clientWidth;

    const parentWidth =
      availableWidth(slot.parentElement);

    return Math.max(
      0,
      Math.min(parentWidth, viewport) -
      horizontalExtras(slot)
    );
  }

  function isVisible(element) {

    if (!element || element.hidden) {
      return false;
    }

    let current = element;

    while (current) {

      const style = getComputedStyle(current);

      if (
        current.hidden ||
        style.display === "none" ||
        style.visibility === "hidden"
      ) {
        return false;
      }

      current = current.parentElement;
    }

    return true;
  }

  function unitId(config) {

    return config.key || config.containerId;
  }

  // ==========================================
  // MOBILE PLACEMENT CLASSIFICATION
  // ==========================================

  function getMobilePosition(slot, pageHeight) {

    // Optional explicit placement for future pages.

    if (slot.dataset.adMobilePosition === "top") {
      return "top";
    }

    if (slot.dataset.adMobilePosition === "middle") {
      return "middle";
    }

    if (slot.dataset.adMobilePosition === "bottom") {
      return "bottom";
    }

    // Existing header and top placements.

    if (
      slot.classList.contains("edu-ad-header") ||
      slot.closest(".main-header") ||
      slot.closest(".dashboard-topbar") ||
      slot.closest(".edu-ad-top-row") ||
      slot.dataset.adType === "top-banner-728"
    ) {
      return "top";
    }

    // Existing bottom placements.

    if (
      slot.closest("footer") ||
      slot.closest(".edu-ad-bottom-row") ||
      slot.classList.contains("edu-ad-bottom-left") ||
      slot.classList.contains("edu-ad-bottom-right")
    ) {
      return "bottom";
    }

    // Automatic classification by page position.

    const rect = slot.getBoundingClientRect();

    const position =
      rect.top +
      window.scrollY +
      rect.height / 2;

    return position <= pageHeight / 2
      ? "top"
      : "bottom";
  }

  // ==========================================
  // CREATE MOBILE ADVERTISEMENT ZONES
  // ==========================================

  function createMobileZones() {

    let topZone =
      document.getElementById("edu-ad-mobile-top");

    let bottomZone =
      document.getElementById("edu-ad-mobile-bottom");

    if (topZone && bottomZone) {

      return {
        topZone,
        bottomZone
      };
    }

    const dashboardMain =
      document.querySelector(".dashboard-main");

    const main =
      dashboardMain ||
      document.querySelector("main") ||
      document.body;

    const header =
      dashboardMain?.querySelector(".dashboard-topbar") ||
      document.querySelector(".main-header");

    const footer =
      main.querySelector("footer") ||
      document.querySelector(".main-footer") ||
      document.querySelector("footer");

    topZone = document.createElement("div");

    topZone.id = "edu-ad-mobile-top";

    topZone.className =
      "edu-ad-mobile-zone edu-ad-mobile-top";

    topZone.setAttribute(
      "aria-label",
      "Advertisements"
    );

    bottomZone = document.createElement("div");

    bottomZone.id = "edu-ad-mobile-bottom";

    bottomZone.className =
      "edu-ad-mobile-zone edu-ad-mobile-bottom";

    bottomZone.setAttribute(
      "aria-label",
      "Advertisements"
    );

    // Top ads appear after navigation.

    if (header) {

      header.insertAdjacentElement(
        "afterend",
        topZone
      );

    } else {

      main.prepend(topZone);
    }

    // Bottom ads appear before footer.

    if (
      footer &&
      (!dashboardMain || dashboardMain.contains(footer))
    ) {

      footer.insertAdjacentElement(
        "beforebegin",
        bottomZone
      );

    } else {

      main.appendChild(bottomZone);
    }

    return {
      topZone,
      bottomZone
    };
  }

  // ==========================================
  // RELOCATE MOBILE ADVERTISEMENTS
  // ==========================================

  function relocateMobileAds(slots) {

    // Measure positions before moving any slots.

    const pageHeight = Math.max(
      document.body.scrollHeight,
      document.documentElement.scrollHeight,
      window.innerHeight
    );

    const placements = slots.map(slot => {

      // Empty slots normally have display:none.
      // Temporarily expose them for measurement.

      slot.dataset.adMeasuring = "true";

      const position =
        getMobilePosition(slot, pageHeight);

      delete slot.dataset.adMeasuring;

      return {
        slot,
        position
      };
    });

    const {
      topZone,
      bottomZone
    } = createMobileZones();

    placements.forEach(({ slot, position }) => {

      slot.dataset.adOriginalType =
        slot.dataset.adType;

      slot.dataset.adPlacement = position;

      slot.classList.add(
        "edu-ad-mobile-relocated"
      );

      // Remove desktop-only inline positioning.

      slot.style.removeProperty("width");
      slot.style.removeProperty("max-width");
      slot.style.removeProperty("min-width");
      slot.style.removeProperty("margin");
      slot.style.removeProperty("position");
      slot.style.removeProperty("left");
      slot.style.removeProperty("right");
      slot.style.removeProperty("top");
      slot.style.removeProperty("bottom");
      slot.style.removeProperty("transform");

      if (position === "middle") {

        const middleZone =
          document.getElementById("homepage-middle-ads") ||
          slot.parentElement;

        const hero = document.querySelector("main > .hero");

        if (hero && middleZone.id === "homepage-middle-ads") {
          hero.insertAdjacentElement("afterend", middleZone);
        }

        middleZone.classList.add(
          "edu-ad-mobile-zone",
          "edu-ad-mobile-middle"
        );

        if (slot.parentElement !== middleZone) {
          middleZone.appendChild(slot);
        }

      } else if (position === "top") {

        topZone.appendChild(slot);

      } else {

        bottomZone.appendChild(slot);
      }
    });
  }

  // ==========================================
  // CHECK WHETHER AN AD UNIT FITS
  // ==========================================

  function configFits(config, width) {

    if (!config || width <= 0) {
      return false;
    }

    if (config.type === "native") {
      return true;
    }

    return config.width <= width + 0.5;
  }

  // ==========================================
  // SELECT MOBILE ADVERTISEMENT UNITS
  // ==========================================

  function planMobileAds(slots) {

    const reservedUnits = new Set(
      loadedAdUnits
    );

    const assignments = new Map();

    // FIRST PASS:
    // Reserve original units that already fit.
    // This protects existing mobile-sized ads.

    slots.forEach(slot => {

      const originalName =
        AD_TYPES[slot.dataset.adType];

      const config =
        AD_CONFIG[originalName];

      if (!config) return;

      const width = getSlotWidth(slot);

      const id = unitId(config);

      if (
        configFits(config, width) &&
        !reservedUnits.has(id)
      ) {

        assignments.set(
          slot,
          originalName
        );

        reservedUnits.add(id);
      }
    });

    // SECOND PASS:
    // Replace oversized units using unused
    // mobile-compatible advertisement units.

    slots.forEach(slot => {

      if (assignments.has(slot)) {
        return;
      }

      const originalName =
        AD_TYPES[slot.dataset.adType];

      const width = getSlotWidth(slot);

      const alternatives =
        MOBILE_FALLBACKS[originalName] || [];

      for (const name of alternatives) {

        const config = AD_CONFIG[name];

        if (!config) continue;

        const id = unitId(config);

        if (
          configFits(config, width) &&
          !reservedUnits.has(id)
        ) {

          assignments.set(slot, name);

          reservedUnits.add(id);

          break;
        }
      }
    });

    return assignments;
  }

  // ==========================================
  // SEQUENTIAL BANNER LOADING
  // ==========================================

  function processNextBanner() {

    if (
      isProcessingQueue ||
      bannerQueue.length === 0
    ) {
      return;
    }

    isProcessingQueue = true;

    const {
      target,
      config,
      slot
    } = bannerQueue.shift();

    target.replaceChildren();

    target.style.width =
      `${config.width}px`;

    target.style.height =
      `${config.height}px`;

    window.atOptions = {

      key: config.key,
      format: config.format,
      height: config.height,
      width: config.width,
      params: {}
    };

    const invokeScript =
      document.createElement("script");

    invokeScript.async = true;

    invokeScript.setAttribute(
      "data-cfasync",
      "false"
    );

    invokeScript.src = config.src;

    let finished = false;

    function finishItem() {

      if (finished) return;

      finished = true;

      setTimeout(() => {

        isProcessingQueue = false;

        processNextBanner();

      }, 150);
    }

    invokeScript.addEventListener(
      "load",
      finishItem,
      { once: true }
    );

    invokeScript.addEventListener(
      "error",
      () => {

        slot.hidden = true;

        slot.dataset.adStatus = "error";

        finishItem();
      },
      { once: true }
    );

    target.appendChild(invokeScript);
  }

  function queueStandardBanner(
    target,
    config,
    slot
  ) {

    bannerQueue.push({
      target,
      config,
      slot
    });

    processNextBanner();
  }

  // ==========================================
  // NATIVE ADVERTISEMENT LOADER
  // ==========================================

  function appendNativeBanner(slot, config) {

    const container =
      document.createElement("div");

    container.id = config.containerId;

    container.style.width = "100%";

    const script =
      document.createElement("script");

    script.async = true;

    script.setAttribute(
      "data-cfasync",
      "false"
    );

    script.src = config.src;

    script.addEventListener(
      "error",
      () => {

        slot.hidden = true;

        slot.dataset.adStatus = "error";
      },
      { once: true }
    );

    slot.replaceChildren(
      container,
      script
    );
  }

  // ==========================================
  // RENDER ADVERTISEMENT
  // ==========================================

  function renderSlot(slot, selectedName) {

    if (
      !slot ||
      slot.hidden ||
      slot.dataset.adRendered === "true"
    ) {
      return;
    }

    const originalName =
      AD_TYPES[slot.dataset.adType];

    const configName =
      selectedName || originalName;

    const config =
      AD_CONFIG[configName];

    if (!config) {

      console.warn(
        "EduAdmin Ads: Unknown ad type:",
        slot.dataset.adType
      );

      return;
    }

    const id = unitId(config);

    // Prevent duplicate advertisement requests.

    if (loadedAdUnits.has(id)) {

      slot.hidden = true;

      slot.dataset.adStatus = "duplicate";

      return;
    }

    // Temporarily expose the empty slot.

    slot.dataset.adMeasuring = "true";

    slot.dataset.adFormat = config.type;

    if (config.type === "banner") {

      slot.style.width =
        `${config.width + horizontalExtras(slot)}px`;

    } else {

      slot.style.width = "100%";
    }

    delete slot.dataset.adMeasuring;

    // Measure using a temporary child so that
    // the empty-slot CSS does not interfere.

    const placeholder =
      document.createElement("div");

    placeholder.style.width = "100%";

    placeholder.style.height = "1px";

    placeholder.style.visibility = "hidden";

    slot.appendChild(placeholder);

    const rect =
      slot.getBoundingClientRect();

    const width =
      rect.width - horizontalExtras(slot);

    const viewport =
      document.documentElement.clientWidth;

    const fits =
      isVisible(slot) &&
      configFits(config, width) &&
      rect.left >= -1 &&
      rect.right <= viewport + 1;

    placeholder.remove();

    if (!fits) {

      slot.hidden = true;

      slot.dataset.adStatus =
        "insufficient-space";

      return;
    }

    loadedAdUnits.add(id);

    slot.dataset.adRendered = "true";

    slot.dataset.adStatus = "requested";

    slot.dataset.adSelectedUnit = configName;

    slot.setAttribute(
      "aria-label",
      "Advertisement"
    );

    if (config.type === "native") {

      appendNativeBanner(
        slot,
        config
      );

      return;
    }

    const bannerBox =
      document.createElement("div");

    bannerBox.className =
      "edu-ad-banner-content";

    bannerBox.style.width =
      `${config.width}px`;

    bannerBox.style.height =
      `${config.height}px`;

    slot.replaceChildren(bannerBox);

    queueStandardBanner(
      bannerBox,
      config,
      slot
    );
  }

  // ==========================================
  // INITIALIZE PAGE ADVERTISEMENTS
  // ==========================================

  function initPageAds() {

    if (pageInitialized) return;

    pageInitialized = true;

    mobileLayout = isMobileScreen();

    const slots = Array.from(

      document.querySelectorAll(
        ".edu-ad-slot[data-ad-type]"
      )

    ).filter(slot => {

      return (
        !slot.hidden &&
        slot.dataset.adRendered !== "true" &&
        !slot.classList.contains(
          "edu-ad-loading-box"
        )
      );
    });

    if (!slots.length) return;

    // Desktop: preserve original placements.

    if (!mobileLayout) {

      slots.forEach(slot => {

        renderSlot(slot);
      });

      return;
    }

    // Mobile: relocate before requesting ads.

    relocateMobileAds(slots);

    // Temporarily expose zones during planning.

    slots.forEach(slot => {

      slot.dataset.adMeasuring = "true";
    });

    const assignments =
      planMobileAds(slots);

    slots.forEach(slot => {

      delete slot.dataset.adMeasuring;
    });

    // Request selected mobile advertisements.

    slots.forEach(slot => {

      const selectedName =
        assignments.get(slot);

      if (!selectedName) {

        slot.hidden = true;

        slot.dataset.adStatus =
          "no-compatible-unit";

        console.warn(
          "EduAdmin Ads: No unused compatible unit:",
          slot.dataset.adType
        );

        return;
      }

      renderSlot(
        slot,
        selectedName
      );
    });
  }

  // ==========================================
  // SCREEN RESIZE PROTECTION
  // ==========================================

  function checkRenderedAds() {

    const slots =
      document.querySelectorAll(
        '.edu-ad-slot[data-ad-rendered="true"]'
      );

    slots.forEach(slot => {

      if (
        slot.dataset.adStatus === "error" ||
        slot.dataset.adDismissed === "true"
      ) {
        return;
      }

      const config =
        AD_CONFIG[
          slot.dataset.adSelectedUnit
        ];

      if (!config) return;

      if (
        slot.hidden &&
        slot.dataset.adStatus !== "resize-hidden"
      ) {
        return;
      }

      slot.hidden = false;

      const rect =
        slot.getBoundingClientRect();

      const width =
        rect.width -
        horizontalExtras(slot);

      const viewport =
        document.documentElement.clientWidth;

      const fits =
        isVisible(slot) &&
        configFits(config, width) &&
        rect.left >= -1 &&
        rect.right <= viewport + 1;

      if (!fits) {

        slot.hidden = true;

        slot.dataset.adStatus =
          "resize-hidden";

      } else {

        slot.dataset.adStatus =
          "requested";
      }
    });
  }

  window.addEventListener(
    "resize",
    () => {

      clearTimeout(resizeTimer);

      resizeTimer = setTimeout(
        checkRenderedAds,
        150
      );
    },
    { passive: true }
  );

  // ==========================================
  // PUBLIC ADVERTISEMENT CONTROLLER
  // ==========================================

  window.EduAdminWebAds = {

    init: initPageAds,

    renderSlot,

    showLoadingAd(container) {

      if (!container || isNativeWrapper) {
        return;
      }

      if (
        container.dataset.adStatus === "duplicate" ||
        container.dataset.adStatus === "error"
      ) {
        return;
      }

      container.hidden = false;

      delete container.dataset.adDismissed;

      container.classList.add(
        "edu-ad-slot",
        "edu-ad-loading-box"
      );

      if (
        container.dataset.adRendered === "true"
      ) {

        checkRenderedAds();

        return;
      }

      container.dataset.adType =
        "bottom-left-300";

      if (isMobileScreen()) {

        const assignments =
          planMobileAds([container]);

        const selectedName =
          assignments.get(container);

        if (!selectedName) {

          container.hidden = true;

          return;
        }

        renderSlot(
          container,
          selectedName
        );

      } else {

        renderSlot(container);
      }
    },

    hideLoadingAd(container) {

      if (!container) return;

      container.hidden = true;

      container.dataset.adDismissed = "true";
    }
  };

  // ==========================================
  // START ON PAGE LOAD
  // ==========================================

  if (document.readyState === "loading") {

    document.addEventListener(
      "DOMContentLoaded",
      initPageAds,
      { once: true }
    );

  } else {

    initPageAds();
  }

})();
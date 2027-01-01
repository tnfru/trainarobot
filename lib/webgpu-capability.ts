export type WebGpuExecutionContext = "dedicated-worker" | "window" | "unknown";

export type WebGpuCapabilitySnapshot = {
  secureContext: boolean;
  hasGpuEntryPoint: boolean;
  userAgent: string;
  platform: string;
  executionContext: WebGpuExecutionContext;
};

type BrowserDescriptor = {
  family: "firefox" | "chromium" | "safari" | "unknown";
  label: string;
  majorVersion: number | null;
  operatingSystem: "windows" | "macos" | "linux" | "android" | "ios" | "unknown";
};

// Keep these in sync with Mozilla's release matrix:
// https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Experimental_features#webgpu_api
const FIREFOX_WINDOWS_RELEASE_MINIMUM = 142;
const FIREFOX_APPLE_SILICON_RELEASE_MINIMUM = 147;

function versionFrom(userAgent: string, pattern: RegExp) {
  const match = userAgent.match(pattern);
  if (!match) return null;
  const version = Number.parseInt(match[1], 10);
  return Number.isFinite(version) ? version : null;
}

function operatingSystem(userAgent: string, platform: string): BrowserDescriptor["operatingSystem"] {
  const identity = `${platform} ${userAgent}`.toLowerCase();
  if (identity.includes("android")) return "android";
  if (identity.includes("iphone") || identity.includes("ipad") || identity.includes("ipod")) return "ios";
  if (identity.includes("win")) return "windows";
  if (identity.includes("mac")) return "macos";
  if (identity.includes("linux") || identity.includes("x11")) return "linux";
  return "unknown";
}

function browserDescriptor(snapshot: WebGpuCapabilitySnapshot): BrowserDescriptor {
  const { userAgent, platform } = snapshot;
  const firefoxVersion = versionFrom(userAgent, /Firefox\/(\d+)/i);
  if (firefoxVersion !== null) {
    return {
      family: "firefox",
      label: `Firefox ${firefoxVersion}`,
      majorVersion: firefoxVersion,
      operatingSystem: operatingSystem(userAgent, platform),
    };
  }

  const chromiumVersion = versionFrom(userAgent, /(?:Chrome|Chromium|Edg)\/(\d+)/i);
  if (chromiumVersion !== null) {
    return {
      family: "chromium",
      label: `Chromium ${chromiumVersion}`,
      majorVersion: chromiumVersion,
      operatingSystem: operatingSystem(userAgent, platform),
    };
  }

  const safariVersion = /Safari\//i.test(userAgent)
    ? versionFrom(userAgent, /Version\/(\d+)/i)
    : null;
  if (safariVersion !== null) {
    return {
      family: "safari",
      label: `Safari ${safariVersion}`,
      majorVersion: safariVersion,
      operatingSystem: operatingSystem(userAgent, platform),
    };
  }

  return {
    family: "unknown",
    label: "This browser",
    majorVersion: null,
    operatingSystem: operatingSystem(userAgent, platform),
  };
}

function contextLabel(context: WebGpuExecutionContext) {
  if (context === "dedicated-worker") return "the dedicated training worker";
  if (context === "window") return "this page";
  return "this browser context";
}

function firefoxMissingGpuReason(snapshot: WebGpuCapabilitySnapshot, browser: BrowserDescriptor) {
  const context = contextLabel(snapshot.executionContext);
  const version = browser.majorVersion;
  if (browser.operatingSystem === "linux" || browser.operatingSystem === "android") {
    return `${browser.label} on ${browser.operatingSystem === "linux" ? "Linux" : "Android"} does not expose WebGPU to ${context}. Firefox Release enables WebGPU on Windows ${FIREFOX_WINDOWS_RELEASE_MINIMUM}+ and Apple-silicon macOS ${FIREFOX_APPLE_SILICON_RELEASE_MINIMUM}+; Linux and other platforms require Firefox Nightly. Use Auto/CPU here or a supported WebGPU browser.`;
  }
  if (browser.operatingSystem === "windows") {
    if (version !== null && version < FIREFOX_WINDOWS_RELEASE_MINIMUM) {
      return `${browser.label} on Windows is too old for release WebGPU. Update to Firefox ${FIREFOX_WINDOWS_RELEASE_MINIMUM} or newer, or use Auto/CPU.`;
    }
    return `${browser.label} on Windows did not expose WebGPU to ${context}. Check about:support → Graphics for disabled hardware acceleration or a driver block, then update Firefox and the GPU driver. Auto safely uses JS CPU.`;
  }
  if (browser.operatingSystem === "macos") {
    if (version !== null && version < FIREFOX_APPLE_SILICON_RELEASE_MINIMUM) {
      return `${browser.label} on macOS is too old for release WebGPU. Firefox Release enables it on Apple silicon from version ${FIREFOX_APPLE_SILICON_RELEASE_MINIMUM}; Intel macOS requires Firefox Nightly. Use Auto/CPU here.`;
    }
    return `${browser.label} on macOS did not expose WebGPU to ${context}. Firefox Release supports Apple silicon from version ${FIREFOX_APPLE_SILICON_RELEASE_MINIMUM}; Intel macOS requires Firefox Nightly. Check about:support → Graphics to confirm the GPU and driver status.`;
  }
  return `${browser.label} did not expose WebGPU to ${context}. Firefox Release supports Windows ${FIREFOX_WINDOWS_RELEASE_MINIMUM}+ and Apple-silicon macOS ${FIREFOX_APPLE_SILICON_RELEASE_MINIMUM}+; other platforms require Firefox Nightly. Auto safely uses JS CPU.`;
}

export function readWebGpuCapabilitySnapshot(
  executionContext: WebGpuExecutionContext = "unknown",
): WebGpuCapabilitySnapshot {
  const runtime = globalThis as typeof globalThis & {
    isSecureContext?: boolean;
    navigator?: Navigator & { gpu?: unknown };
  };
  const runtimeNavigator = runtime.navigator;
  return {
    secureContext: runtime.isSecureContext === true,
    hasGpuEntryPoint: Boolean(runtimeNavigator?.gpu),
    userAgent: runtimeNavigator?.userAgent ?? "",
    platform: runtimeNavigator?.platform ?? "",
    executionContext,
  };
}

export function webGpuEntryPointFailure(snapshot: WebGpuCapabilitySnapshot) {
  if (!snapshot.secureContext) {
    return "WebGPU requires a secure context. Open Train a Robot over HTTPS or localhost; GPU training will not start on plain HTTP from another host.";
  }
  if (snapshot.hasGpuEntryPoint) return null;

  const browser = browserDescriptor(snapshot);
  if (browser.family === "firefox") return firefoxMissingGpuReason(snapshot, browser);
  return `${browser.label} does not expose WebGPU to ${contextLabel(snapshot.executionContext)}. Update the browser and GPU driver, or use Auto/CPU. Auto safely uses JS CPU.`;
}

export function webGpuAdapterUnavailableReason(snapshot: WebGpuCapabilitySnapshot) {
  const browser = browserDescriptor(snapshot);
  if (browser.family === "firefox") {
    return `${browser.label} exposes WebGPU but returned no GPU adapter. Check about:support → Graphics for the active GPU, hardware acceleration, and driver blocks; then update Firefox and the GPU driver. Auto safely uses JS CPU.`;
  }
  if (browser.family === "chromium" && browser.operatingSystem === "linux") {
    return `${browser.label} on Linux found no GPU adapter. With NVIDIA, Chromium 147+ needs native Wayland. Check chrome://version for --ozone-platform=wayland and chrome://gpu for hardware-accelerated WebGPU. Auto uses JS CPU safely.`;
  }
  return `${browser.label} exposes WebGPU but returned no GPU adapter. Check browser hardware acceleration and update the browser and GPU driver. Auto safely uses JS CPU.`;
}

export function webGpuAdapterRequestFailureReason(
  snapshot: WebGpuCapabilitySnapshot,
  error: unknown,
) {
  const browser = browserDescriptor(snapshot);
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return `${browser.label} failed while requesting a GPU adapter (${detail}). Check browser GPU diagnostics and the graphics driver. Auto safely uses JS CPU.`;
}

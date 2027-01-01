const SUPPORTED_BROWSERS = new Set(["chromium", "firefox"]);
const CPU_LIST_PATTERN = /^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/;

export function normalizeBenchmarkBrowsers(values) {
  if (values === undefined) return ["chromium", "firefox"];

  const browsers = [
    ...new Set(
      values
        .flatMap((value) => value.split(","))
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
  if (browsers.length === 0) {
    throw new Error("--browser must select at least one browser");
  }

  const invalidBrowsers = browsers.filter((name) => !SUPPORTED_BROWSERS.has(name));
  if (invalidBrowsers.length > 0) {
    throw new Error(`Unknown browser(s): ${invalidBrowsers.join(", ")}`);
  }
  return browsers;
}

export function normalizeCpuList(value) {
  if (!CPU_LIST_PATTERN.test(value)) {
    throw new Error(`Invalid Linux CPU list: ${value}`);
  }

  const ranges = value
    .split(",")
    .map((part) => {
      const [startText, endText = startText] = part.split("-");
      const start = Number(startText);
      const end = Number(endText);
      if (end < start) throw new Error(`Invalid Linux CPU range: ${part}`);
      return [start, end];
    })
    .sort(([leftStart, leftEnd], [rightStart, rightEnd]) => leftStart - rightStart || leftEnd - rightEnd);

  const merged = [];
  for (const [start, end] of ranges) {
    const previous = merged.at(-1);
    if (previous && start <= previous[1] + 1) {
      previous[1] = Math.max(previous[1], end);
    } else {
      merged.push([start, end]);
    }
  }

  return merged
    .map(([start, end]) => (start === end ? String(start) : `${start}-${end}`))
    .join(",");
}

export function cpuListsEquivalent(left, right) {
  if (left === null || right === null) return false;
  try {
    return normalizeCpuList(left) === normalizeCpuList(right);
  } catch {
    return false;
  }
}

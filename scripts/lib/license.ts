import type { LicenseFamily } from "../../src/schemas/catalog.js";

const KNOWN_LICENSES: Record<string, string> = {
  iina: "GPL-3.0",
  keka: "MPL-2.0",
  rectangle: "MIT",
  stats: "MIT",
  ghostty: "MIT",
  iterm2: "GPL-2.0",
  cyberduck: "GPL-3.0",
  "7zip": "LGPL-2.1",
  ffmpeg: "LGPL-2.1 / GPL-3.0",
};

export function classifyAnyLicense(params: {
  rawLicense?: string | null;
  explicitIsOpenSource?: boolean;
  explicitPricing?: "free" | "freemium" | "paid";
  slug?: string;
}): {
  license: string;
  licenseFamily: LicenseFamily;
  openState: "oss" | "closed" | "unknown";
  isOpenSource: boolean;
} {
  const preset = params.slug ? KNOWN_LICENSES[params.slug] : undefined;
  const raw = (preset ?? params.rawLicense ?? "").trim();

  if (params.explicitIsOpenSource === false) {
    if (params.explicitPricing === "paid") {
      return {
        license: "商业专有",
        licenseFamily: "Proprietary",
        openState: "closed",
        isOpenSource: false,
      };
    }
    return {
      license: "Freeware",
      licenseFamily: "Freeware",
      openState: "closed",
      isOpenSource: false,
    };
  }

  if (!raw || raw.toLowerCase() === "unknown") {
    if (params.explicitIsOpenSource === true) {
      return {
        license: "开源协议",
        licenseFamily: "OtherOSS",
        openState: "oss",
        isOpenSource: true,
      };
    }
    return {
      license: "未标注",
      licenseFamily: "Unknown",
      openState: "unknown",
      isOpenSource: false,
    };
  }

  const lower = raw.toLowerCase();
  const upper = raw.toUpperCase();

  // Closed-source / Proprietary / Freeware markers in Scoop, Homebrew, Flathub
  if (
    lower.includes("proprietary") ||
    lower.includes("commercial") ||
    lower.includes("shareware") ||
    lower.includes("trialware") ||
    lower.includes("eula") ||
    lower.includes("all rights reserved") ||
    lower.includes("closed")
  ) {
    return {
      license: "商业专有",
      licenseFamily: "Proprietary",
      openState: "closed",
      isOpenSource: false,
    };
  }

  if (lower.includes("freeware") || lower === "free-to-use") {
    return {
      license: "Freeware",
      licenseFamily: "Freeware",
      openState: "closed",
      isOpenSource: false,
    };
  }

  if (lower.includes("licenseref-homebrew-cannot-represent")) {
    return {
      license: "复合协议",
      licenseFamily: "OtherOSS",
      openState: "oss",
      isOpenSource: true,
    };
  }

  if (
    upper.includes("APACHE-2.0") &&
    upper.includes("MIT") &&
    !upper.includes("GPL")
  ) {
    return {
      license: "MIT / Apache-2.0",
      licenseFamily: "MIT",
      openState: "oss",
      isOpenSource: true,
    };
  }

  if (upper.includes("AGPL")) {
    return {
      license: "AGPL-3.0",
      licenseFamily: "AGPL",
      openState: "oss",
      isOpenSource: true,
    };
  }

  if (upper.includes("MPL-2.0") || upper.includes("MPL 2.0") || upper === "MPL") {
    return {
      license: "MPL-2.0",
      licenseFamily: "MPL-2.0",
      openState: "oss",
      isOpenSource: true,
    };
  }

  if (
    upper.startsWith("LGPL") ||
    (upper.includes("LGPL") && !upper.includes("GPL-3.0-ONLY"))
  ) {
    const ver = upper.includes("3.0") ? "LGPL-3.0" : "LGPL-2.1";
    return {
      license: preset ?? ver,
      licenseFamily: "LGPL",
      openState: "oss",
      isOpenSource: true,
    };
  }

  if (upper.includes("GPL")) {
    const ver =
      (upper.includes("2.0") ||
        upper.includes("GPL2") ||
        upper.includes("GPL-2")) &&
      !upper.includes("3.0") &&
      !upper.includes("GPL3") &&
      !upper.includes("GPL-3")
        ? "GPL-2.0"
        : "GPL-3.0";
    return {
      license: ver,
      licenseFamily: "GPL",
      openState: "oss",
      isOpenSource: true,
    };
  }

  if (/\bMIT\b/.test(upper) || upper.startsWith("MIT-")) {
    return {
      license: "MIT",
      licenseFamily: "MIT",
      openState: "oss",
      isOpenSource: true,
    };
  }

  if (upper.includes("APACHE")) {
    return {
      license: "Apache-2.0",
      licenseFamily: "Apache-2.0",
      openState: "oss",
      isOpenSource: true,
    };
  }

  if (upper.includes("BSD") || upper === "ISC" || upper.includes("0BSD")) {
    const label =
      upper === "ISC"
        ? "ISC"
        : upper.includes("2-CLAUSE")
          ? "BSD-2-Clause"
          : "BSD-3-Clause";
    return {
      license: label,
      licenseFamily: "BSD-ISC",
      openState: "oss",
      isOpenSource: true,
    };
  }

  if (
    upper.includes("UNLICENSE") ||
    upper.includes("PUBLIC DOMAIN") ||
    upper.includes("PUBLIC-DOMAIN") ||
    upper.includes("CC0") ||
    upper.includes("WTFPL")
  ) {
    return {
      license: "Public Domain",
      licenseFamily: "PublicDomain",
      openState: "oss",
      isOpenSource: true,
    };
  }

  const concise =
    raw.length > 22
      ? raw.split(/\s+AND\s+|\s+OR\s+|[,|]/i)[0].trim().slice(0, 22)
      : raw;

  return {
    license: concise || "开源协议",
    licenseFamily: "OtherOSS",
    openState: "oss",
    isOpenSource: true,
  };
}

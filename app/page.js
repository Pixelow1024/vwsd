"use client";
import { useState, useRef, useCallback } from "react";

// ===== VW CI COLOR DEFINITIONS =====
const VW_COLORS = {
  primary: {
    "VW Dark Blue": { hex: "#001e50", rgb: [0, 30, 80], tolerance: 35 },
    "White": { hex: "#ffffff", rgb: [255, 255, 255], tolerance: 20 },
  },
  supplementary: {
    "VW New Horizon 100": { hex: "#997f67", rgb: [153, 127, 103], tolerance: 25 },
    "VW New Horizon 80": { hex: "#ad9985", rgb: [173, 153, 133], tolerance: 25 },
    "VW New Horizon 60": { hex: "#c2b2a3", rgb: [194, 178, 163], tolerance: 25 },
    "VW New Horizon 40": { hex: "#d6ccbf", rgb: [214, 204, 191], tolerance: 25 },
    "VW New Horizon 20": { hex: "#ebe5dc", rgb: [235, 229, 220], tolerance: 25 },
    "VW Digital Cobalt": { hex: "#11192e", rgb: [17, 25, 46], tolerance: 30 },
    "VW Digital Cobalt 80": { hex: "#404759", rgb: [64, 71, 89], tolerance: 25 },
    "VW Digital Cobalt 60": { hex: "#707582", rgb: [112, 117, 130], tolerance: 25 },
    "VW Digital Cobalt 40": { hex: "#a1a3ab", rgb: [161, 163, 171], tolerance: 25 },
    "VW Digital Cobalt 20": { hex: "#d0d1d5", rgb: [208, 209, 213], tolerance: 25 },
  },
  eyecatcher: {
    "VW Amber": { hex: "#f08203", rgb: [240, 130, 3], tolerance: 30 },
    "VW Mint Blue": { hex: "#00e1cd", rgb: [0, 225, 205], tolerance: 30 },
    "VW Medium Purple": { hex: "#8d39aa", rgb: [141, 57, 170], tolerance: 30 },
  },
  additional: {
    "Black": { hex: "#000000", rgb: [0, 0, 0], tolerance: 20 },
  }
};

const ALL_VW = { ...VW_COLORS.primary, ...VW_COLORS.supplementary, ...VW_COLORS.eyecatcher, ...VW_COLORS.additional };
const BRAND_UI_COLORS = { ...VW_COLORS.primary, ...VW_COLORS.supplementary };
const EYECATCHER_BG_COLORS = { ...VW_COLORS.primary, ...VW_COLORS.eyecatcher };

function colorDist(a, b) {
  // Weighted Euclidean for perceptual accuracy
  const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  const rmean = (a[0] + b[0]) / 2;
  return Math.sqrt((2 + rmean/256) * dr*dr + 4 * dg*dg + (2 + (255-rmean)/256) * db*db);
}

function matchColor(rgb, palette, maxDist = 40) {
  let best = null, bestD = Infinity;
  for (const [name, c] of Object.entries(palette)) {
    const d = colorDist(rgb, c.rgb);
    const tol = c.tolerance || maxDist;
    if (d < bestD) { bestD = d; best = { name, ...c, distance: d, matched: d <= tol }; }
  }
  return best?.matched ? best : null;
}

function rgbToHex(r, g, b) {
  return "#" + [r, g, b].map(x => x.toString(16).padStart(2, "0")).join("");
}

function getPixel(data, w, x, y) {
  const i = (y * w + x) * 4;
  return [data[i], data[i+1], data[i+2], data[i+3]];
}

// Detect zones: photo (high variance) vs flat UI (low variance)
function detectZones(data, w, h) {
  const blockSize = Math.max(4, Math.min(16, Math.floor(Math.min(w, h) / 30)));
  const zones = [];

  for (let by = 0; by < h; by += blockSize) {
    for (let bx = 0; bx < w; bx += blockSize) {
      const pixels = [];
      const endY = Math.min(by + blockSize, h);
      const endX = Math.min(bx + blockSize, w);
      for (let y = by; y < endY; y += 2) {
        for (let x = bx; x < endX; x += 2) {
          const [r, g, b] = getPixel(data, w, x, y);
          pixels.push([r, g, b]);
        }
      }
      const avgR = pixels.reduce((s, p) => s + p[0], 0) / pixels.length;
      const avgG = pixels.reduce((s, p) => s + p[1], 0) / pixels.length;
      const avgB = pixels.reduce((s, p) => s + p[2], 0) / pixels.length;
      const variance = pixels.reduce((s, p) => {
        return s + Math.pow(p[0]-avgR, 2) + Math.pow(p[1]-avgG, 2) + Math.pow(p[2]-avgB, 2);
      }, 0) / pixels.length;

      zones.push({
        x: bx, y: by, w: endX - bx, h: endY - by,
        blockSize,
        avgRGB: [Math.round(avgR), Math.round(avgG), Math.round(avgB)],
        variance,
        isFlat: variance < 150,
      });
    }
  }
  return zones;
}

// Find the boundary between photo and text/brand area.
// Scans BOTH axes: horizontal split (Stage on bottom) and vertical split (Stage on side).
// Picks whichever axis shows a stronger contrast between photo and Stage regions.
//
// Returns: {
//   orientation: "horizontal" | "vertical",
//   y, x: boundary coordinate on the relevant axis (the other is null),
//   stageSide: "bottom" | "top" | "left" | "right",
//   profile: diagnostic data,
//   reason, chosenIdx
// }
function findPhotoBoundary(data, w, h) {
  const fallback = {
    orientation: "horizontal",
    y: Math.floor(h * 0.65),
    x: null,
    stageSide: "bottom",
    profile: [],
    reason: "default",
  };
  if (!data || w === 0 || h === 0) return fallback;

  // Helper: build a per-line "VW-palette presence" profile along one axis.
  // direction = "horizontal": each entry is one row (scan across columns)
  // direction = "vertical":   each entry is one column (scan across rows)
  const buildProfile = (direction) => {
    const outerStep = direction === "horizontal"
      ? Math.max(2, Math.floor(h / 120))
      : Math.max(2, Math.floor(w / 120));
    const innerStep = direction === "horizontal"
      ? Math.max(2, Math.floor(w / 200))
      : Math.max(2, Math.floor(h / 200));
    const outerMax = direction === "horizontal" ? h : w;
    const innerMax = direction === "horizontal" ? w : h;

    const lines = [];
    for (let o = 0; o < outerMax; o += outerStep) {
      let vwCount = 0, bgCount = 0, total = 0;
      for (let i = 0; i < innerMax; i += innerStep) {
        const [x, y] = direction === "horizontal" ? [i, o] : [o, i];
        const [r, g, b] = getPixel(data, w, x, y);
        total++;
        const match = matchColor([r, g, b], ALL_VW, 40);
        if (match) {
          vwCount++;
          if (match.name.startsWith("VW New Horizon") || match.name === "White") bgCount++;
        }
      }
      lines.push({
        coord: o,
        total,
        vwRatio: vwCount / (total || 1),
        bgRatio: bgCount / (total || 1),
      });
    }
    // 3-line rolling smooth
    const smooth = lines.map((_, i) => {
      const a = lines[Math.max(0, i - 1)].bgRatio;
      const b = lines[i].bgRatio;
      const c = lines[Math.min(lines.length - 1, i + 1)].bgRatio;
      return (a + b + c) / 3;
    });
    return { lines, smooth };
  };

  // Helper: find the largest contiguous segment of Stage-dominant lines
  // (bgRatio >= 0.5) touching either end of the profile.
  // Returns { side, startIdx, endIdx, meanBg } or null.
  // side: "start" (touches first line) or "end" (touches last line).
  const findStageSegment = (smooth) => {
    const n = smooth.length;
    if (n < 6) return null;
    const stageThreshold = 0.5;
    const continueThreshold = 0.4;

    // Try from end toward start
    {
      let endIdx = n - 1;
      let startIdx = endIdx;
      while (startIdx >= 0 && smooth[startIdx] >= continueThreshold) startIdx--;
      startIdx++;
      if (startIdx < n && smooth[startIdx] >= stageThreshold && endIdx - startIdx + 1 >= Math.max(3, n * 0.1)) {
        const slice = smooth.slice(startIdx, endIdx + 1);
        const mean = slice.reduce((s, v) => s + v, 0) / slice.length;
        if (mean >= 0.5) {
          return { side: "end", startIdx, endIdx, meanBg: mean };
        }
      }
    }
    // Try from start toward end
    {
      let startIdx = 0;
      let endIdx = 0;
      while (endIdx < n && smooth[endIdx] >= continueThreshold) endIdx++;
      endIdx--;
      if (endIdx >= 0 && smooth[startIdx] >= stageThreshold && endIdx - startIdx + 1 >= Math.max(3, n * 0.1)) {
        const slice = smooth.slice(startIdx, endIdx + 1);
        const mean = slice.reduce((s, v) => s + v, 0) / slice.length;
        if (mean >= 0.5) {
          return { side: "start", startIdx, endIdx, meanBg: mean };
        }
      }
    }
    return null;
  };

  // Helper: compute "contrast" — how much stronger the Stage region is vs the photo region.
  const scoreContrast = (smooth, seg) => {
    if (!seg) return -Infinity;
    const stageSlice = smooth.slice(seg.startIdx, seg.endIdx + 1);
    const photoSlice = seg.side === "end"
      ? smooth.slice(0, seg.startIdx)
      : smooth.slice(seg.endIdx + 1);
    if (photoSlice.length === 0) return -Infinity;
    const stageMean = stageSlice.reduce((s, v) => s + v, 0) / stageSlice.length;
    const photoMean = photoSlice.reduce((s, v) => s + v, 0) / photoSlice.length;
    return stageMean - photoMean;
  };

  // Build profiles for both axes
  const hProf = buildProfile("horizontal");
  const vProf = buildProfile("vertical");

  const hSeg = findStageSegment(hProf.smooth);
  const vSeg = findStageSegment(vProf.smooth);

  const hScore = scoreContrast(hProf.smooth, hSeg);
  const vScore = scoreContrast(vProf.smooth, vSeg);

  // Build a diagnostic profile (for the horizontal axis, as before, for UI)
  const diagProfile = hProf.lines.map((r, i) => ({
    row: i,
    y: r.coord,
    yPct: Math.round(r.coord / h * 100),
    variance: Math.round(hProf.smooth[i] * 100),
    vwRatio: Math.round(r.vwRatio * 100),
    bgRatio: Math.round(hProf.smooth[i] * 100),
  }));

  // Decision: pick whichever orientation has a valid segment AND higher contrast.
  // Horizontal is strongly preferred (most VW layouts are horizontal).
  const horizontalWins = hSeg && (!vSeg || hScore >= vScore - 0.05);
  const verticalWins = vSeg && vScore > hScore + 0.1; // vertical must win decisively

  if (horizontalWins) {
    const boundaryRow = hSeg.side === "end" ? hSeg.startIdx : hSeg.endIdx;
    return {
      orientation: "horizontal",
      y: hProf.lines[boundaryRow].coord,
      x: null,
      stageSide: hSeg.side === "end" ? "bottom" : "top",
      profile: diagProfile,
      reason: `horizontal-split stageSide=${hSeg.side === "end" ? "bottom" : "top"} bg=${Math.round(hSeg.meanBg * 100)}% contrast=${hScore.toFixed(2)}`,
      chosenIdx: boundaryRow,
    };
  }
  if (verticalWins) {
    const boundaryCol = vSeg.side === "end" ? vSeg.startIdx : vSeg.endIdx;
    return {
      orientation: "vertical",
      y: null,
      x: vProf.lines[boundaryCol].coord,
      stageSide: vSeg.side === "end" ? "right" : "left",
      profile: diagProfile,
      reason: `vertical-split stageSide=${vSeg.side === "end" ? "right" : "left"} bg=${Math.round(vSeg.meanBg * 100)}% contrast=${vScore.toFixed(2)}`,
      chosenIdx: boundaryCol,
    };
  }

  // No valid segment found — fall back to 65% of height.
  return {
    orientation: "horizontal",
    y: Math.floor(h * 0.65),
    x: null,
    stageSide: "bottom",
    profile: diagProfile,
    reason: "fallback-65pct",
    chosenIdx: -1,
  };
}

// Analyze UI (non-photo) zone colors
function analyzeUIColors(zones, photoBoundary) {
  const uiZones = zones.filter(z => z.isFlat && z.y >= photoBoundary * 0.9);
  const photoZones = zones.filter(z => z.y < photoBoundary);
  const flatOnPhoto = zones.filter(z => z.isFlat && z.y < photoBoundary);

  // Quantize UI zone colors
  const colorMap = {};
  for (const z of uiZones) {
    const [r, g, b] = z.avgRGB;
    const qr = Math.round(r / 4) * 4;
    const qg = Math.round(g / 4) * 4;
    const qb = Math.round(b / 4) * 4;
    const key = `${qr},${qg},${qb}`;
    colorMap[key] = (colorMap[key] || 0) + z.w * z.h;
  }

  const totalArea = uiZones.reduce((s, z) => s + z.w * z.h, 0);
  const sorted = Object.entries(colorMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([key, area]) => {
      const [r, g, b] = key.split(",").map(Number);
      const pct = totalArea > 0 ? (area / totalArea * 100) : 0;
      const match = matchColor([r, g, b], ALL_VW, 35);
      return { rgb: [r, g, b], hex: rgbToHex(r, g, b), percentage: pct.toFixed(1), area, vwMatch: match, zone: "UI" };
    });

  return { uiColors: sorted, uiZones, photoZones, flatOnPhoto, totalUIArea: totalArea };
}

// Detect logo area. Logo VW sits in the Stage area (below photoBoundary),
// typically in the lower-right or lower-center. The detector scans candidate
// regions and scores each. Rejects regions where the surrounding area is
// dominated by eye-catcher colors (Amber, Mint Blue, Medium Purple) — those
// are eye-catchers, not logos.
function detectLogo(data, w, h, zones, photoBoundary) {
  const results = { found: false, position: null, details: [], estimatedSize: 0, candidates: [] };

  const shorter = Math.min(w, h);
  const expectedD = Math.round(shorter * 0.0925); // middle of 8.5-10% range
  const searchPad = Math.max(expectedD * 3, 60);

  // Determine where to search. Three cases:
  // - photoBoundary === 0: fullscreen mode, search in bottom 40% of the banner
  //   (logo is typically overlaid on the lower part of the photo, per brandbook)
  // - photoBoundary valid (between 0 and 0.95*h): standard layout, search below Stage line
  // - photoBoundary unreliable (>= 0.95*h or null): fallback to bottom 30%
  let stageTop;
  if (photoBoundary === 0) {
    stageTop = Math.floor(h * 0.6); // fullscreen: focus search on lower 40%
  } else if (photoBoundary != null && photoBoundary < h * 0.95) {
    stageTop = photoBoundary;
  } else {
    stageTop = Math.floor(h * 0.7);
  }

  // Priority-weighted candidate regions. Per brandbook:
  // standard layout → logo near right edge of Stage, bottom.
  // small/narrow formats → logo centered (when ruchoma linia is omitted).
  // Top corners are very rare for logo placement — low priority.
  // Each region has explicit x1/y1/x2/y2 so bottom regions reach all the way
  // to h (logos are often placed right at the bottom edge with a small margin).
  const regionH = Math.min(searchPad, Math.floor((h - stageTop) * 1.1));
  const bottomY2 = h;
  const bottomY1 = Math.max(stageTop, h - regionH);
  const topY1 = 0;
  const topY2 = Math.min(h, searchPad);

  const corners = [
    // Wide bottom regions that reach the very bottom of the banner
    {
      name: "prawy dolny",
      x1: Math.max(0, w - searchPad * 1.5),
      y1: bottomY1, x2: w, y2: bottomY2,
      priority: 1.0,
    },
    {
      name: "dolny srodek",
      x1: Math.max(0, Math.floor(w / 2 - searchPad * 1.2)),
      x2: Math.min(w, Math.floor(w / 2 + searchPad * 1.2)),
      y1: bottomY1, y2: bottomY2,
      priority: 1.0,
    },
    {
      name: "lewy dolny",
      x1: 0,
      x2: Math.min(w, searchPad * 1.5),
      y1: bottomY1, y2: bottomY2,
      priority: 1.0,
    },
    // Top regions — valid for pionowe layouts with ruchoma linia vertical.
    // Per brandbook sec 3.1: vertical line along left/right edge → logo at top.
    {
      name: "prawy gorny",
      x1: Math.max(0, w - searchPad), y1: topY1,
      x2: w, y2: topY2,
      priority: 0.9,
    },
    {
      name: "lewy gorny",
      x1: 0, y1: topY1,
      x2: Math.min(w, searchPad), y2: topY2,
      priority: 0.9,
    },
    {
      name: "gorny srodek",
      x1: Math.max(0, Math.floor(w / 2 - searchPad)),
      x2: Math.min(w, Math.floor(w / 2 + searchPad)),
      y1: topY1, y2: topY2,
      priority: 0.3,
    },
  ].map(c => ({
    name: c.name,
    priority: c.priority,
    x1: Math.floor(c.x1),
    y1: Math.floor(c.y1),
    x2: Math.floor(c.x2),
    y2: Math.floor(c.y2),
  }));

  const step = expectedD < 40 ? 1 : 2;

  // Eye-catcher colors used for rejection
  const eyecatcherColors = [
    VW_COLORS.eyecatcher["VW Amber"].rgb,
    VW_COLORS.eyecatcher["VW Mint Blue"].rgb,
    VW_COLORS.eyecatcher["VW Medium Purple"].rgb,
  ];

  for (const region of corners) {
    let darkBlueCount = 0;
    let whiteCount = 0;
    let eyecatcherBgCount = 0;
    const dbPoints = [];

    for (let y = region.y1; y < region.y2; y += step) {
      for (let x = region.x1; x < region.x2; x += step) {
        const [r, g, b] = getPixel(data, w, x, y);
        const dbDist = colorDist([r, g, b], VW_COLORS.primary["VW Dark Blue"].rgb);
        const wDist = colorDist([r, g, b], VW_COLORS.primary["White"].rgb);
        if (dbDist < 60) {
          darkBlueCount++;
          dbPoints.push([x, y]);
        }
        if (wDist < 35) whiteCount++;
        // Check if pixel is close to any eye-catcher color
        for (const ecRgb of eyecatcherColors) {
          if (colorDist([r, g, b], ecRgb) < 60) {
            eyecatcherBgCount++;
            break;
          }
        }
      }
    }

    const realDb = darkBlueCount * step * step;
    const realEcBg = eyecatcherBgCount * step * step;
    const regionArea = (region.x2 - region.x1) * (region.y2 - region.y1);
    const ecBgRatio = realEcBg / (regionArea || 1);

    let bboxW = 0, bboxH = 0;
    if (dbPoints.length >= 10) {
      const xs = dbPoints.map(p => p[0]);
      const ys = dbPoints.map(p => p[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs);
      const minY = Math.min(...ys), maxY = Math.max(...ys);
      bboxW = maxX - minX;
      bboxH = maxY - minY;
    }

    // Find the densest square window — this locates the actual logo circle,
    // separating it from the ruchoma linia (thin horizontal/vertical) and the
    // "Samochody Dostawcze" / "Commercial Vehicles" text.
    // Grid resolution: expectedD * 0.5 steps.
    let bestSquareDensity = 0;
    let bestSquareX = 0, bestSquareY = 0, bestSquareCount = 0;
    if (dbPoints.length >= 5) {
      const winSize = expectedD; // expected circle diameter
      const gridStep = Math.max(2, Math.floor(expectedD / 4));
      for (let gy = region.y1; gy < region.y2 - winSize; gy += gridStep) {
        for (let gx = region.x1; gx < region.x2 - winSize; gx += gridStep) {
          let count = 0;
          for (const [px, py] of dbPoints) {
            if (px >= gx && px < gx + winSize && py >= gy && py < gy + winSize) {
              count++;
            }
          }
          const density = count / (winSize * winSize / (step * step));
          if (count > bestSquareCount) {
            bestSquareCount = count;
            bestSquareDensity = density;
            bestSquareX = gx;
            bestSquareY = gy;
          }
        }
      }
    }

    // Expected density for a VW logo circle: ring + two letters ≈ 40% of the disk,
    // and the disk is π/4 ≈ 78% of the square. So expected density ≈ 0.4 * 0.78 ≈ 0.31.
    // A ruchoma linia (thin horizontal line in a square window) has density
    // ≈ lineThickness / winSize ≈ 3/60 ≈ 0.05. Text has density ~0.2.
    // Require density >= 0.15 to qualify as logo circle.
    const squareDensityOK = bestSquareDensity >= 0.15;

    // REJECTION: if the region is dominated by eye-catcher colors (>15% of area),
    // it's an eye-catcher, not a logo.
    const isEyecatcherRegion = ecBgRatio > 0.15;

    results.candidates.push({
      region: region.name,
      priority: region.priority,
      realDb,
      bboxW, bboxH,
      bestSquareDensity: bestSquareDensity.toFixed(2),
      bestSquareCount,
      squareDensityOK,
      ecBgRatio: (ecBgRatio * 100).toFixed(1) + "%",
      isEyecatcherRegion,
    });

    if (isEyecatcherRegion) continue;

    if (squareDensityOK && bestSquareCount >= 5) {
      // Score: density closer to expected 0.31 is better. Region priority multiplier.
      const densityScore = 1 - Math.min(1, Math.abs(bestSquareDensity - 0.31) * 2);
      const totalScore = densityScore * region.priority;
      if (!results.found || totalScore > (results._bestScore || -Infinity)) {
        results.found = true;
        results.position = region.name;
        results._bestScore = totalScore;
        results.details = [`Wykryto logo w regionie: ${region.name} (Dark Blue total: ${realDb}px, logo circle density: ${bestSquareDensity.toFixed(2)} w oknie ${expectedD}x${expectedD}px, priority: ${region.priority})`];
        // Diameter: the dense square is sized expectedD, which is our estimate.
        // Refine using the dark-blue mass inside the square (more robust than bbox).
        const massInSquare = bestSquareCount * step * step;
        const estFromMass = Math.round(2 * Math.sqrt(massInSquare / (Math.PI * 0.4)));
        // Clamp to reasonable range around expectedD
        results.estimatedSize = Math.max(expectedD * 0.5, Math.min(expectedD * 1.5, estFromMass));
        results.estimatedSize = Math.round(results.estimatedSize);
      }
    }
  }

  if (!results.found) {
    const topCandidate = results.candidates.sort((a, b) => parseFloat(b.bestSquareDensity) - parseFloat(a.bestSquareDensity))[0];
    results.details.push(`NIE WYKRYTO LOGO. Najlepszy kandydat: ${topCandidate?.region || "?"} (density: ${topCandidate?.bestSquareDensity || 0}, potrzebne >= 0.15; Dark Blue total: ${topCandidate?.realDb || 0}px; eye-catcher-bg: ${topCandidate?.ecBgRatio || "0%"}).`);
  }

  return results;
}

// Detect moving line (ruchoma linia) - horizontal or vertical.
// Searches for a thin line in either VW Dark Blue or White.
// Per brandbook sec 3.1: the line can be horizontal (bottom of layout) OR vertical
// (along left/right edge of layout). Both orientations are valid.
// In fullscreen mode the line is overlaid on the photo.
function detectMovingLine(data, w, h, photoBoundary, layoutMode) {
  const results = { found: false, details: [], color: null, orientation: null, position: null };

  // Helper: scan a line of pixels at constant perpendicular coordinate, return coverage metrics.
  // direction = "horizontal" → scan across x at constant y
  // direction = "vertical"   → scan across y at constant x
  const scanLine = (perpCoord, targetRgb, tolerance, direction) => {
    const len = direction === "horizontal" ? w : h;
    let matchPixels = 0;
    let currentRun = 0;
    let longestRun = 0;
    const runs = [];
    let runStart = -1;

    for (let t = 0; t < len; t++) {
      const [x, y] = direction === "horizontal" ? [t, perpCoord] : [perpCoord, t];
      const [r, g, b] = getPixel(data, w, x, y);
      const dist = colorDist([r, g, b], targetRgb);
      if (dist < tolerance) {
        matchPixels++;
        if (runStart === -1) runStart = t;
        currentRun++;
        if (currentRun > longestRun) longestRun = currentRun;
      } else {
        if (runStart !== -1 && currentRun >= 3) {
          runs.push({ start: runStart, length: currentRun });
        }
        runStart = -1;
        currentRun = 0;
      }
    }
    if (runStart !== -1 && currentRun >= 3) {
      runs.push({ start: runStart, length: currentRun });
    }
    return { matchPixels, longestRun, runs, len };
  };

  // Helper: check thinness by looking at perpendicular neighbors.
  // For a horizontal line at y: check rows y-3..y-1 and y+1..y+3.
  // For a vertical line at x: check columns x-3..x-1 and x+1..x+3.
  const isLineThin = (perpCoord, targetRgb, tolerance, direction) => {
    const len = direction === "horizontal" ? w : h;
    const perpMax = direction === "horizontal" ? h : w;
    let side1 = 0, side2 = 0;
    for (const d of [-3, -2, -1]) {
      const neigh = perpCoord + d;
      if (neigh < 0 || neigh >= perpMax) continue;
      for (let t = 0; t < len; t += 4) {
        const [x, y] = direction === "horizontal" ? [t, neigh] : [neigh, t];
        const [r, g, b] = getPixel(data, w, x, y);
        if (colorDist([r, g, b], targetRgb) < tolerance) side1++;
      }
    }
    for (const d of [1, 2, 3]) {
      const neigh = perpCoord + d;
      if (neigh < 0 || neigh >= perpMax) continue;
      for (let t = 0; t < len; t += 4) {
        const [x, y] = direction === "horizontal" ? [t, neigh] : [neigh, t];
        const [r, g, b] = getPixel(data, w, x, y);
        if (colorDist([r, g, b], targetRgb) < tolerance) side2++;
      }
    }
    const threshold = (len / 4) * 0.4;
    return !(side1 > threshold && side2 > threshold);
  };

  // Scan ranges depend on orientation and mode.
  // Horizontal line: scan y in lower half (standard → near Stage top, fullscreen → 50-100% h)
  // Vertical line: scan x in left/right narrow strips (line is at layout edge)
  const scanRangesH = layoutMode === "fullscreen"
    ? [{ start: Math.floor(h * 0.4), end: h - 2 }]
    : [{ start: Math.floor(photoBoundary * 0.85), end: h - 2 }];

  // For vertical line: scan left 20% and right 20% of the banner width.
  const scanRangesV = [
    { start: 2, end: Math.floor(w * 0.2) },
    { start: Math.floor(w * 0.8), end: w - 2 },
  ];

  const colorVariants = [
    { name: "VW Dark Blue", rgb: VW_COLORS.primary["VW Dark Blue"].rgb, tolerance: 50 },
    { name: "White",        rgb: VW_COLORS.primary["White"].rgb,        tolerance: 30 },
  ];

  let bestCandidate = null;

  // Scan horizontal lines
  for (const variant of colorVariants) {
    for (const range of scanRangesH) {
      for (let y = range.start; y < range.end; y++) {
        const scan = scanLine(y, variant.rgb, variant.tolerance, "horizontal");
        const totalRunLength = scan.runs.reduce((s, r) => s + r.length, 0);
        const coverageRatio = totalRunLength / scan.len;
        const longestRatio = scan.longestRun / scan.len;

        if (coverageRatio > 0.9) continue;
        if (coverageRatio < 0.3 || longestRatio < 0.15) continue;
        if (!isLineThin(y, variant.rgb, variant.tolerance, "horizontal")) continue;

        const score = coverageRatio + longestRatio;
        if (!bestCandidate || score > bestCandidate.score) {
          bestCandidate = {
            orientation: "pozioma",
            position: y,
            color: variant.name,
            coverage: coverageRatio,
            longest: longestRatio,
            runs: scan.runs.length,
            score,
          };
        }
      }
    }
  }

  // Scan vertical lines
  for (const variant of colorVariants) {
    for (const range of scanRangesV) {
      for (let x = range.start; x < range.end; x++) {
        const scan = scanLine(x, variant.rgb, variant.tolerance, "vertical");
        const totalRunLength = scan.runs.reduce((s, r) => s + r.length, 0);
        const coverageRatio = totalRunLength / scan.len;
        const longestRatio = scan.longestRun / scan.len;

        if (coverageRatio > 0.9) continue;
        if (coverageRatio < 0.3 || longestRatio < 0.15) continue;
        if (!isLineThin(x, variant.rgb, variant.tolerance, "vertical")) continue;

        const score = coverageRatio + longestRatio;
        if (!bestCandidate || score > bestCandidate.score) {
          bestCandidate = {
            orientation: "pionowa",
            position: x,
            color: variant.name,
            coverage: coverageRatio,
            longest: longestRatio,
            runs: scan.runs.length,
            score,
          };
        }
      }
    }
  }

  if (bestCandidate) {
    results.found = true;
    results.color = bestCandidate.color;
    results.orientation = bestCandidate.orientation;
    results.position = bestCandidate.position;
    const coordName = bestCandidate.orientation === "pozioma" ? "y" : "x";
    results.details.push(
      `Ruchoma linia wykryta (${bestCandidate.orientation}) na ${coordName}=${bestCandidate.position}px (kolor: ${bestCandidate.color}, pokrycie: ${(bestCandidate.coverage * 100).toFixed(0)}%, najdluzszy odcinek: ${(bestCandidate.longest * 100).toFixed(0)}%, segmentow: ${bestCandidate.runs})`
    );
  } else {
    results.details.push("NIE WYKRYTO RUCHOMEJ LINII. Sprawdz, czy cienka linia (pozioma lub pionowa, w kolorze VW Dark Blue lub biala) jest obecna przy krawedzi logo.");
  }

  return results;
}

// Detect eye-catcher
function detectEyecatcher(zones, photoBoundary) {
  const results = { found: false, count: 0, details: [], colors: [] };

  // Eye-catchers are colored rectangles on/near the photo area
  // Look for clusters of eyecatcher-colored flat zones
  const ecZones = zones.filter(z => {
    if (!z.isFlat) return false;
    if (z.y > photoBoundary) return false;
    const match = matchColor(z.avgRGB, EYECATCHER_BG_COLORS, 45);
    if (!match) return false;
    // Exclude VW Dark Blue and White as those are too common
    if (match.name === "White" || match.name === "VW Dark Blue") return false;
    return true;
  });

  // Also check for VW Dark Blue rectangles on the photo (common eye-catcher bg)
  const darkBlueOnPhoto = zones.filter(z => {
    if (!z.isFlat) return false;
    if (z.y > photoBoundary * 0.95) return false;
    const match = matchColor(z.avgRGB, { "VW Dark Blue": VW_COLORS.primary["VW Dark Blue"] }, 40);
    return match !== null;
  });

  // Cluster nearby zones into separate eye-catchers
  // Two zones belong to the same cluster if they are adjacent (distance < 2x block size)
  if (ecZones.length > 2) {
    results.found = true;
    const blockSize = ecZones[0].w;
    const clusterDist = blockSize * 3;
    const clusters = [];
    const assigned = new Set();

    for (let i = 0; i < ecZones.length; i++) {
      if (assigned.has(i)) continue;
      const cluster = [i];
      assigned.add(i);
      // Expand cluster greedily
      let changed = true;
      while (changed) {
        changed = false;
        for (let j = 0; j < ecZones.length; j++) {
          if (assigned.has(j)) continue;
          // Check if zone j is close to any zone already in cluster
          const isClose = cluster.some((k) => {
            const a = ecZones[k];
            const b = ecZones[j];
            const dx = Math.abs((a.x + a.w / 2) - (b.x + b.w / 2));
            const dy = Math.abs((a.y + a.h / 2) - (b.y + b.h / 2));
            return dx < clusterDist && dy < clusterDist;
          });
          if (isClose) {
            cluster.push(j);
            assigned.add(j);
            changed = true;
          }
        }
      }
      clusters.push(cluster);
    }

    // Only count clusters that have enough zones (at least 2 blocks) and similar color
    const validClusters = clusters.filter((c) => c.length >= 2);
    results.count = validClusters.length;

    for (const cluster of validClusters) {
      const avgR = cluster.reduce((s, k) => s + ecZones[k].avgRGB[0], 0) / cluster.length;
      const avgG = cluster.reduce((s, k) => s + ecZones[k].avgRGB[1], 0) / cluster.length;
      const avgB = cluster.reduce((s, k) => s + ecZones[k].avgRGB[2], 0) / cluster.length;
      const clusterColor = matchColor([Math.round(avgR), Math.round(avgG), Math.round(avgB)], EYECATCHER_BG_COLORS, 45);
      results.colors.push(clusterColor?.name || "nieznany");

      // Also compute bounding box of this cluster for layout validation
      const xs = cluster.map(k => ecZones[k].x);
      const ys = cluster.map(k => ecZones[k].y);
      const ws = cluster.map(k => ecZones[k].x + ecZones[k].w);
      const hs = cluster.map(k => ecZones[k].y + ecZones[k].h);
      results.positions = results.positions || [];
      results.positions.push({
        x1: Math.min(...xs),
        y1: Math.min(...ys),
        x2: Math.max(...ws),
        y2: Math.max(...hs),
      });
    }
    results.details.push(`Wykryto ${results.count} eye-catcher${results.count === 1 ? "" : "y"} w kolorach: ${results.colors.join(", ")}`);
  }

  if (darkBlueOnPhoto.length > 3) {
    // Check if these form a rectangle (text overlay on photo)
    const minX = Math.min(...darkBlueOnPhoto.map(z => z.x));
    const maxX = Math.max(...darkBlueOnPhoto.map(z => z.x + z.w));
    const minY = Math.min(...darkBlueOnPhoto.map(z => z.y));
    const maxY = Math.max(...darkBlueOnPhoto.map(z => z.y + z.h));
    const area = (maxX - minX) * (maxY - minY);
    const photoArea = (photoBoundary * (zones[0]?.w || 1)) || 1;

    if (area > 100 && area < photoArea * 0.3) {
      if (!results.found) {
        results.found = true;
        results.count++;
        results.colors.push("VW Dark Blue");
        results.details.push(`Wykryto element overlay/eye-catcher w kolorze VW Dark Blue na zdjeciu`);
      }
    }
  }

  return results;
}

// Analyze photo area for CI compliance
function analyzePhoto(data, w, h, photoBoundary) {
  const results = {
    colorProfile: { digitalCobalt: 0, newHorizon: 0, amber: 0, other: 0 },
    brightness: 0,
    contrast: 0,
    saturation: 0,
    issues: [],
    positives: [],
  };

  const pixels = [];
  for (let y = 0; y < photoBoundary; y += 3) {
    for (let x = 0; x < w; x += 3) {
      const [r, g, b] = getPixel(data, w, x, y);
      pixels.push([r, g, b]);
    }
  }

  if (pixels.length === 0) return results;

  // Analyze color temperature and profile
  let totalBrightness = 0;
  let minBright = 255, maxBright = 0;
  let totalSat = 0;
  let warmPixels = 0, coolPixels = 0, neutralPixels = 0;
  let veryDarkPixels = 0, veryBrightPixels = 0;
  let oversaturated = 0;
  let redDominant = 0;

  for (const [r, g, b] of pixels) {
    const brightness = (r + g + b) / 3;
    totalBrightness += brightness;
    minBright = Math.min(minBright, brightness);
    maxBright = Math.max(maxBright, brightness);

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    totalSat += sat;

    if (sat > 0.85) oversaturated++;
    if (brightness < 30) veryDarkPixels++;
    if (brightness > 240) veryBrightPixels++;

    // Color temperature
    if (r > b + 30) warmPixels++;
    else if (b > r + 30) coolPixels++;
    else neutralPixels++;

    if (r > 200 && g < 100 && b < 100) redDominant++;

    // Match to VW photo color profiles
    const dbDist = colorDist([r, g, b], [17, 25, 46]);
    const nhDist = colorDist([r, g, b], [173, 153, 133]);
    const amDist = colorDist([r, g, b], [240, 130, 3]);

    if (dbDist < 120) results.colorProfile.digitalCobalt++;
    else if (nhDist < 100) results.colorProfile.newHorizon++;
    else if (amDist < 100) results.colorProfile.amber++;
    else results.colorProfile.other++;
  }

  results.brightness = totalBrightness / pixels.length;
  results.contrast = maxBright - minBright;
  results.saturation = totalSat / pixels.length;

  const total = pixels.length;
  const warmRatio = warmPixels / total;
  const coolRatio = coolPixels / total;
  const oversatRatio = oversaturated / total;
  const veryDarkRatio = veryDarkPixels / total;
  const redRatio = redDominant / total;

  // CI photo guidelines checks

  // 1. Color profile should include Digital Cobalt tones in shadows
  const dcRatio = results.colorProfile.digitalCobalt / total;
  if (dcRatio > 0.05) {
    results.positives.push("Obecne tony Digital Cobalt w cieniach (zgodne z CI)");
  }

  // 2. New Horizon warmth
  const nhRatio = results.colorProfile.newHorizon / total;
  if (nhRatio > 0.03) {
    results.positives.push("Obecne cieple tony New Horizon (zgodne z CI)");
  }

  // 3. Amber accents
  const amRatio = results.colorProfile.amber / total;
  if (amRatio > 0.01) {
    results.positives.push("Obecne akcenty Amber (zgodne z CI)");
  }

  // Issues
  if (oversatRatio > 0.15) {
    results.issues.push("Zbyt wysoka saturacja w zdjeciu. Zdjecia powinny miec naturalna, subtelna kolorystyke.");
  }

  if (veryDarkRatio > 0.4) {
    results.issues.push("Zdjecie zbyt ciemne. Brak wyraznego punktu skupienia.");
  }

  if (results.brightness < 60) {
    results.issues.push("Srednia jasnosc zdjecia bardzo niska. Zdjecia powinny byc jasne i czytelne.");
  }

  if (results.contrast < 80) {
    results.issues.push("Niski kontrast w zdjeciu. Elementy moga byc slabo widoczne.");
  }

  if (redRatio > 0.1) {
    results.issues.push("Dominacja czerwieni. Kolorystyka zdjec powinna opierac sie na tonach Digital Cobalt, New Horizon i Amber.");
  }

  if (warmRatio > 0.7 && coolRatio < 0.1) {
    results.issues.push("Brak kontrastu cieple/zimne swiatlo. CI wymaga kontrastu cieplego swiatla z niebieskmi tonami w cieniach.");
  }

  if (dcRatio < 0.02 && coolRatio < 0.15) {
    results.issues.push("Brak niebieskich tonow Digital Cobalt w cieniach. CI wymaga aby cienie mialy odcien niebieskawy.");
  }

  if (results.issues.length === 0 && results.positives.length > 0) {
    results.positives.push("Kolorystyka zdjecia ogolnie zgodna z wytycznymi CI.");
  }

  return results;
}

// ===== MAIN ANALYSIS =====
function fullAnalysis(data, w, h, layoutMode = "standard") {
  const zones = detectZones(data, w, h);

  // Layout mode determines whether we try to find a photo/Stage boundary.
  // - "standard": photo on one side, Stage (bg New Horizon/White + VW logo/text)
  //               on the opposite side (horizontal or vertical split)
  // - "fullscreen": photo fills the whole banner, brand elements overlaid on photo
  let photoBoundary, photoProfile, photoRegion;
  if (layoutMode === "fullscreen") {
    photoBoundary = h;
    photoProfile = { y: h, x: null, orientation: "fullscreen", stageSide: null, profile: [], reason: "fullscreen-mode: no Stage separation" };
    photoRegion = { orientation: "fullscreen", x1: 0, y1: 0, x2: w, y2: h };
  } else {
    const photoBoundaryResult = findPhotoBoundary(data, w, h);
    photoProfile = photoBoundaryResult;
    // Compute the photo region rectangle based on orientation and stageSide.
    // For downstream consumers that only need a single Y coord, expose one
    // through photoBoundary - but for split layouts it may not be meaningful.
    if (photoBoundaryResult.orientation === "vertical") {
      // Vertical split: photo is on one side, Stage on the other.
      if (photoBoundaryResult.stageSide === "right") {
        // Stage on right → photo occupies x=0..x (the boundary)
        photoRegion = { orientation: "vertical", stageSide: "right", x1: 0, y1: 0, x2: photoBoundaryResult.x, y2: h };
      } else {
        // Stage on left → photo occupies x..w
        photoRegion = { orientation: "vertical", stageSide: "left", x1: photoBoundaryResult.x, y1: 0, x2: w, y2: h };
      }
      photoBoundary = h; // no meaningful Y boundary for vertical split
    } else {
      // Horizontal split (default)
      if (photoBoundaryResult.stageSide === "bottom") {
        photoRegion = { orientation: "horizontal", stageSide: "bottom", x1: 0, y1: 0, x2: w, y2: photoBoundaryResult.y };
        photoBoundary = photoBoundaryResult.y;
      } else {
        photoRegion = { orientation: "horizontal", stageSide: "top", x1: 0, y1: photoBoundaryResult.y, x2: w, y2: h };
        photoBoundary = photoBoundaryResult.y;
      }
    }
  }

  const uiAnalysis = analyzeUIColors(zones, photoBoundary);

  // In fullscreen mode, logo can be anywhere on the photo. Pass h as boundary
  // so detectLogo searches the whole banner (not just below a Stage line).
  const logoSearchBoundary = layoutMode === "fullscreen" ? 0 : photoBoundary;
  const logo = detectLogo(data, w, h, zones, logoSearchBoundary);
  const movingLine = detectMovingLine(data, w, h, photoBoundary, layoutMode);
  const eyecatcher = detectEyecatcher(zones, photoBoundary);
  const photo = analyzePhoto(data, w, h, photoBoundary);
  const logoReqs = {
    shorterSide: Math.min(w, h),
    minLogo: Math.ceil(Math.min(w, h) * 0.085),
    maxLogo: Math.ceil(Math.min(w, h) * 0.10),
  };

  // Build check results
  const checks = {};

  // Helper: mark a check as "not applicable" for the current layout mode.
  const notApplicable = (msg) => ({
    status: "unchecked",
    score: 0,
    detail: `Nie dotyczy layoutu "${layoutMode}": ${msg}`,
    notApplicable: true,
  });

  // 1. LOGO PRESENCE
  if (logo.found) {
    checks.logo_presence = { status: "pass", score: 100, detail: logo.details.join(". ") };
  } else {
    checks.logo_presence = { status: "fail", score: 0, detail: "Logo VW nie zostalo wykryte na bannerze. KRYTYCZNY BLAD." };
  }

  // 2. LOGO POSITION
  if (logo.found) {
    // Edge positions valid in standard layouts
    const edgePositions = ["prawy dolny", "lewy dolny", "prawy gorny", "lewy gorny"];
    // Center positions valid when ruchoma linia is omitted (small formats, format S)
    // or in pionowe/wąskie layouty where logo is centered horizontally
    const centerPositions = ["dolny srodek", "gorny srodek"];
    if (edgePositions.includes(logo.position)) {
      checks.logo_position = { status: "pass", score: 100, detail: `Logo w pozycji: ${logo.position} (przy krawedzi, zgodne z CI)` };
    } else if (centerPositions.includes(logo.position)) {
      checks.logo_position = { status: "pass", score: 100, detail: `Logo w pozycji: ${logo.position}. Ta pozycja jest dopuszczalna w malych/waskich formatach gdzie ruchoma linia jest pomijana (np. format S) lub w ukladach wysrodkowanych.` };
    } else {
      checks.logo_position = { status: "warning", score: 50, detail: `Logo w pozycji: ${logo.position}. CI wymaga umieszczenia przy krawedzi layoutu lub wysrodkowania przy malych formatach.` };
    }
  } else {
    checks.logo_position = { status: "fail", score: 0, detail: "BRAK LOGO. Nie mozna ocenic pozycji." };
  }

  // 3. LOGO SIZE
  if (logo.found && logo.estimatedSize > 0) {
    const sizeOK = logo.estimatedSize >= logoReqs.minLogo * 0.8 && logo.estimatedSize <= logoReqs.maxLogo * 1.2;
    checks.logo_size = {
      status: sizeOK ? "pass" : "warning",
      score: sizeOK ? 90 : 50,
      detail: `Szacowany rozmiar logo: ~${logo.estimatedSize}px. Wymagany: ${logoReqs.minLogo}-${logoReqs.maxLogo}px (8.5-10% z ${logoReqs.shorterSide}px). Zweryfikuj dokladnie.`
    };
  } else {
    checks.logo_size = { status: "fail", score: 0, detail: "BRAK LOGO. Nie mozna ocenic rozmiaru." };
  }

  // 4. LOGO COLOR (depends on logo detection)
  if (logo.found) {
    checks.logo_color = { status: "unchecked", score: 0, detail: "Logo wykryte. Zweryfikuj recznie: dozwolone kolory to White, VW Dark Blue lub Black. Zakaz: gradient, zdjecie w logo, inny kolor." };
  } else {
    checks.logo_color = { status: "fail", score: 0, detail: "BRAK LOGO. Nie mozna ocenic kolorystyki logo." };
  }

  // 5. LOGO CLEARSPACE (depends on logo detection)
  if (logo.found) {
    checks.logo_clearspace = { status: "unchecked", score: 0, detail: "Logo wykryte. Zweryfikuj recznie: pole ochronne min 1/2 srednicy (1/4 z ruchoma linia). Brak obcych elementow w polu." };
  } else {
    checks.logo_clearspace = { status: "fail", score: 0, detail: "BRAK LOGO. Nie mozna ocenic pola ochronnego." };
  }

  // 6. MOVING LINE
  if (movingLine.found) {
    checks.moving_line = { status: "pass", score: 90, detail: movingLine.details.join(". ") + ` Kolor: ${movingLine.color}. Zweryfikuj grubosc proporcjonalna do logo.` };
  } else {
    checks.moving_line = { status: "fail", score: 0, detail: "Ruchoma linia NIE WYKRYTA. Wymagana w wiekszosci formatow (wyjqtek: male formaty S)." };
  }

  // 7. UI COLOR PALETTE
  if (layoutMode === "fullscreen") {
    checks.color_palette = notApplicable("w layoucie pelnoekranowym nie ma wydzielonej strefy brandowej. Kolory elementow nalozonych na zdjecie nalezy zweryfikowac recznie.");
  } else {
    const uiColors = uiAnalysis.uiColors;
    const totalUIArea = uiColors.reduce((s, c) => s + parseFloat(c.percentage), 0);
    const matchedUIArea = uiColors.filter(c => c.vwMatch).reduce((s, c) => s + parseFloat(c.percentage), 0);
    const uiCompliance = totalUIArea > 0 ? (matchedUIArea / totalUIArea * 100) : 0;

    if (uiCompliance >= 90) {
      checks.color_palette = { status: "pass", score: 100, detail: `${uiCompliance.toFixed(0)}% kolorow UI zgodnych z paleta VW. Analiza obejmuje TYLKO strefy brandowe (nie zdjecie).` };
    } else if (uiCompliance >= 70) {
      checks.color_palette = { status: "warning", score: Math.round(uiCompliance), detail: `${uiCompliance.toFixed(0)}% kolorow UI zgodnych. Wykryto kolory spoza palety VW w elementach brandowych.` };
    } else {
      checks.color_palette = { status: "fail", score: Math.round(uiCompliance * 0.5), detail: `Tylko ${uiCompliance.toFixed(0)}% kolorow UI zgodnych z paleta VW. KRYTYCZNY BLAD kolorystyczny.` };
    }
  }

  // 8. BACKGROUND COLOR
  if (layoutMode === "fullscreen") {
    checks.background_color = notApplicable("brak wydzielonego tla strefy brandowej - elementy lezą bezposrednio na zdjeciu.");
  } else {
    const uiColors = uiAnalysis.uiColors;
    const bgColors = uiColors.filter(c => parseFloat(c.percentage) > 10);
    const bgMain = bgColors[0];
    const allowedBg = ["White", "VW Dark Blue", "VW New Horizon 20", "VW New Horizon 40", "VW New Horizon 60", "VW New Horizon 80", "VW New Horizon 100", "VW Digital Cobalt"];
    if (bgMain?.vwMatch && allowedBg.includes(bgMain.vwMatch.name)) {
      checks.background_color = { status: "pass", score: 100, detail: `Tlo strefy brandowej: ${bgMain.vwMatch.name} (${bgMain.hex})` };
    } else if (bgMain?.vwMatch) {
      checks.background_color = { status: "warning", score: 60, detail: `Tlo: ${bgMain.vwMatch.name}. Preferowane kolory tla: White, Dark Blue, New Horizon.` };
    } else {
      checks.background_color = { status: "fail", score: 20, detail: `Kolor tla (${bgMain?.hex || "?"}) nie odpowiada zadnemu kolorowi VW CI.` };
    }
  }

  // 9. IMAGE RATIO
  if (layoutMode === "fullscreen") {
    checks.image_ratio = notApplicable("w layoucie pelnoekranowym zdjecie zajmuje 100% kadru, elementy brandowe sa nalozone na zdjecie.");
  } else {
    // Calculate photo size as a percentage of the relevant axis:
    // - horizontal split (Stage on top/bottom) → photo height / banner height
    // - vertical split (Stage on left/right) → photo width / banner width
    let photoRatio, axisLabel;
    if (photoRegion.orientation === "vertical") {
      const photoW = photoRegion.x2 - photoRegion.x1;
      photoRatio = Math.round(photoW / w * 100);
      axisLabel = `szerokosc zdjecia (Stage po stronie: ${photoRegion.stageSide === "left" ? "lewej" : "prawej"})`;
    } else {
      const photoH = photoRegion.y2 - photoRegion.y1;
      photoRatio = Math.round(photoH / h * 100);
      axisLabel = `wysokosc zdjecia (Stage po stronie: ${photoRegion.stageSide === "top" ? "gornej" : "dolnej"})`;
    }

    if (photoRatio >= 55 && photoRatio <= 85) {
      checks.image_ratio = { status: "pass", score: 100, detail: `Zdjecie zajmuje ~${photoRatio}% layoutu — ${axisLabel}. Wymagane: 60-80%, tolerancja +/- 5%.` };
    } else if (photoRatio >= 45 && photoRatio <= 92) {
      const dev = photoRatio < 60 ? 60 - photoRatio : photoRatio - 80;
      checks.image_ratio = { status: "warning", score: Math.max(40, 100 - dev * 4), detail: `Zdjecie: ~${photoRatio}% layoutu — ${axisLabel}. Odchylenie od wymaganego zakresu 60-80%.` };
    } else {
      checks.image_ratio = { status: "fail", score: 10, detail: `Zdjecie: ~${photoRatio}% layoutu — ${axisLabel}. Znacznie poza zakresem 60-80%.` };
    }
  }

  // 10. EYE-CATCHER
  if (eyecatcher.found) {
    const validColors = ["VW Amber", "VW Mint Blue", "VW Medium Purple", "VW Dark Blue", "White"];
    const allValid = eyecatcher.colors.every(c => validColors.includes(c));
    const positions = eyecatcher.positions || [];

    // Helper: check if two eye-catchers are "side by side" (in one row).
    // Side-by-side means their bounding boxes overlap vertically (same row)
    // OR overlap horizontally (same column, stacked vertically).
    const areInSameRow = (p1, p2) => {
      const vertOverlap = Math.min(p1.y2, p2.y2) - Math.max(p1.y1, p2.y1);
      const p1H = p1.y2 - p1.y1;
      const p2H = p2.y2 - p2.y1;
      const minH = Math.min(p1H, p2H);
      return vertOverlap > minH * 0.5;
    };
    const areInSameColumn = (p1, p2) => {
      const horizOverlap = Math.min(p1.x2, p2.x2) - Math.max(p1.x1, p2.x1);
      const p1W = p1.x2 - p1.x1;
      const p2W = p2.x2 - p2.x1;
      const minW = Math.min(p1W, p2W);
      return horizOverlap > minW * 0.5;
    };

    if (!allValid) {
      checks.eyecatcher = { status: "warning", score: 50, detail: `Eye-catcher: ${eyecatcher.colors.join(", ")}. Sprawdz, czy kolor jest dozwolony (Amber, Mint Blue, Medium Purple, Dark Blue, White).` };
    } else if (eyecatcher.count <= 1) {
      checks.eyecatcher = { status: "pass", score: 100, detail: `Eye-catcher wykryty (${eyecatcher.colors.join(", ")}). 1 na layout, kolory poprawne.` };
    } else if (eyecatcher.count === 2 && positions.length === 2) {
      // Two eye-catchers: allowed only if they're in the same row or column (aligned).
      const [p1, p2] = positions;
      const sameRow = areInSameRow(p1, p2);
      const sameCol = areInSameColumn(p1, p2);
      if (sameRow || sameCol) {
        checks.eyecatcher = { status: "pass", score: 100, detail: `2 eye-catchery wykryte (${eyecatcher.colors.join(", ")}), ulozone ${sameRow ? "obok siebie w poziomie" : "obok siebie w pionie"}. Uklad zgodny z CI.` };
      } else {
        checks.eyecatcher = { status: "fail", score: 30, detail: `2 eye-catchery wykryte, ale nie sa ulozone obok siebie w jednym rzedzie (ani poziomym, ani pionowym). CI dopuszcza max 2 eye-catchery tylko obok siebie.` };
      }
    } else {
      checks.eyecatcher = { status: "fail", score: 20, detail: `Wykryto ${eyecatcher.count} eye-catcherow. CI dopuszcza max 2 (i tylko obok siebie w jednym rzedzie).` };
    }
  } else {
    checks.eyecatcher = { status: "pass", score: 100, detail: "Brak eye-catchera (opcjonalny element)." };
  }

  // 11. PHOTO QUALITY & STYLE
  const photoIssues = photo.issues.length;
  const photoPositives = photo.positives.length;
  if (photoIssues === 0) {
    checks.photo_quality = { status: "pass", score: 100, detail: photo.positives.join(". ") || "Zdjecie zgodne z wytycznymi." };
  } else if (photoIssues <= 2 && photoPositives > 0) {
    checks.photo_quality = { status: "warning", score: 60, detail: `Uwagi: ${photo.issues.join(". ")}. Pozytywne: ${photo.positives.join(". ")}` };
  } else {
    checks.photo_quality = { status: "fail", score: 20, detail: `PROBLEMY: ${photo.issues.join(". ")}` };
  }

  // 12. PHOTO COLOR PROFILE
  const dcPct = (photo.colorProfile.digitalCobalt / (photo.colorProfile.digitalCobalt + photo.colorProfile.newHorizon + photo.colorProfile.amber + photo.colorProfile.other + 1) * 100);
  const nhPct = (photo.colorProfile.newHorizon / (photo.colorProfile.digitalCobalt + photo.colorProfile.newHorizon + photo.colorProfile.amber + photo.colorProfile.other + 1) * 100);
  checks.photo_colors = {
    status: dcPct > 5 || nhPct > 3 ? "pass" : "warning",
    score: dcPct > 5 || nhPct > 3 ? 85 : 50,
    detail: `Profil kolorystyczny zdjecia: Digital Cobalt ${dcPct.toFixed(0)}%, New Horizon ${nhPct.toFixed(0)}%, Jasnosc: ${photo.brightness.toFixed(0)}/255, Saturacja: ${(photo.saturation * 100).toFixed(0)}%`
  };

  // TYPOGRAPHY (manual but needs default state)
  if (!checks.typography) {
    checks.typography = { status: "unchecked", score: 0, detail: "Wymaga recznej weryfikacji: VW Head Bold dla headline, VW Head Light dla subline, zdania z kropka, wyrownanie wysrodkowane." };
  }

  // MOVING LINE RULES (manual but needs default state)
  if (!checks.moving_line_rules) {
    if (movingLine.found) {
      const ruleDesc = layoutMode === "fullscreen"
        ? "Ruchoma linia wykryta. Zweryfikuj recznie: grubosc proporcjonalna do logo, poprawny odstep. (W layoucie pelnoekranowym linia nachodzi na zdjecie - to jest normalne.)"
        : "Ruchoma linia wykryta. Zweryfikuj recznie: linia nie nachodzi na zdjecie, grubosc proporcjonalna do logo, poprawny odstep.";
      checks.moving_line_rules = { status: "unchecked", score: 0, detail: ruleDesc };
    } else {
      checks.moving_line_rules = { status: "fail", score: 0, detail: "BRAK RUCHOMEJ LINII. Nie mozna ocenic zasad." };
    }
  }

  // LEGAL TEXT (manual, default unchecked)
  if (!checks.legal_text) {
    const legalDesc = layoutMode === "fullscreen"
      ? "Wymaga recznej weryfikacji: legal wyrownany do lewej, nalozony na zdjecie, czytelny na tle fotografii, poprawny rozmiar."
      : "Wymaga recznej weryfikacji: legal wyrownany do lewej, ponizej ruchomej linii, poprawny rozmiar.";
    checks.legal_text = { status: "unchecked", score: 0, detail: legalDesc };
  }

  return {
    checks,
    zones,
    photoBoundary,
    photoProfile,
    photoRegion,
    uiAnalysis,
    logo,
    movingLine,
    eyecatcher,
    photo,
    logoReqs,
    layoutMode,
  };
}

// ===== CHECK DEFINITIONS =====
const CHECK_DEFS = [
  { id: "logo_presence", category: "Logo", name: "Obecnosc logo VW", weight: 15, desc: "Logo VW (z napisem Commercial Vehicles / Samochody Dostawcze) musi byc obecne." },
  { id: "logo_position", category: "Logo", name: "Pozycja logo", weight: 10, desc: "Logo przy krawedzi layoutu (naroznik), nigdy wysrodkowane." },
  { id: "logo_size", category: "Logo", name: "Rozmiar logo (8.5-10%)", weight: 8, desc: "Srednica logo = 8.5-10% krotszego boku formatu." },
  { id: "logo_color", category: "Logo", name: "Kolorystyka logo", weight: 8, desc: "Tylko White, VW Dark Blue lub Black. Zakaz: gradient, zdjecie, inny kolor.", type: "manual" },
  { id: "logo_clearspace", category: "Logo", name: "Pole ochronne logo", weight: 8, desc: "Min 1/2 srednicy (1/4 z ruchoma linia). Brak obcych elementow w polu.", type: "manual" },
  { id: "moving_line", category: "Ruchoma linia", name: "Obecnosc ruchomej linii", weight: 8, desc: "Ruchoma linia laczaca sie z logo, poprawna grubosc, kolor (Dark Blue / White)." },
  { id: "moving_line_rules", category: "Ruchoma linia", name: "Zasady ruchomej linii", weight: 5, desc: "Linia nie nachodzi na zdjecie, grubosc proporcjonalna do logo, poprawny odstep.", type: "manual" },
  { id: "color_palette", category: "Kolorystyka", name: "Paleta kolorow UI", weight: 12, desc: "Elementy brandowe (tlo, ramka, tekst) wylacznie w kolorach VW CI." },
  { id: "background_color", category: "Kolorystyka", name: "Kolor tla strefy brandowej", weight: 6, desc: "White, VW Dark Blue, New Horizon lub Digital Cobalt." },
  { id: "image_ratio", category: "Layout", name: "Proporcje zdjecia (60-80%)", weight: 8, desc: "Zdjecie powinno zajmowac 60-80% powierzchni layoutu." },
  { id: "typography", category: "Typografia", name: "Typografia (VW Head Bold)", weight: 8, desc: "Headline: VW Head Bold. Subline: VW Head Light. Zdania z kropka. Wyrownanie wysrodkowane.", type: "manual" },
  { id: "eyecatcher", category: "Eye-catcher", name: "Eye-catcher", weight: 5, desc: "Max 1. Kolory: Dark Blue, White, Amber, Mint Blue, Medium Purple. Przy krawedzi zdjecia." },
  { id: "photo_quality", category: "Fotografia", name: "Jakosc i styl zdjecia", weight: 8, desc: "Naturalna kolorystyka, brak znieksztalcen, wyrazne skupienie na produkcie, dobre oswietlenie." },
  { id: "photo_colors", category: "Fotografia", name: "Profil kolorystyczny zdjecia", weight: 6, desc: "Tony Digital Cobalt w cieniach, New Horizon w neutralnych, Amber jako cieply akcent." },
  { id: "legal_text", category: "Layout", name: "Tekst prawny", weight: 3, desc: "Legal wyrownany do lewej, ponizej ruchomej linii, poprawny rozmiar.", type: "manual" },
];

const STATUS = {
  pass: { icon: "\u2705", label: "Zgodne", color: "#059669", bg: "#f0fdf4", border: "#bbf7d0" },
  fail: { icon: "\u274C", label: "Niezgodne", color: "#dc2626", bg: "#fef2f2", border: "#fecaca" },
  warning: { icon: "\u26A0\uFE0F", label: "Uwaga", color: "#d97706", bg: "#fffbeb", border: "#fde68a" },
  unchecked: { icon: "\u2B1C", label: "Do sprawdzenia", color: "#6b7280", bg: "#f9fafb", border: "#e5e7eb" },
};

export default function VWBrandChecker() {
  const [image, setImage] = useState(null);
  const [imageInfo, setImageInfo] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [layoutMode, setLayoutMode] = useState("standard"); // "standard" | "fullscreen"
  const [manualOverrides, setManualOverrides] = useState({});
  const [feedback, setFeedback] = useState({}); // { checkId: { correct: bool, note: string } }
  const [editingNote, setEditingNote] = useState(null);
  const [noteText, setNoteText] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [activeTab, setActiveTab] = useState("checks");
  const canvasRef = useRef(null);
  const fileRef = useRef(null);

  const handleUpload = useCallback((e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAnalyzing(true);
    setManualOverrides({});
    setFeedback({});
    setEditingNote(null);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        setImageInfo({ width: img.width, height: img.height, name: file.name, size: (file.size / 1024).toFixed(0) });
        const canvas = canvasRef.current;
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, img.width, img.height);
        const result = fullAnalysis(data.data, img.width, img.height, layoutMode);
        setAnalysis(result);
        setImage(ev.target.result);
        setAnalyzing(false);
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }, [layoutMode]);

  // Re-run analysis when the user changes the layout mode (without re-uploading).
  const changeLayoutMode = useCallback((mode) => {
    setLayoutMode(mode);
    if (!image || !canvasRef.current) return;
    setAnalyzing(true);
    // Small delay so the UI shows the analyzing state briefly
    setTimeout(() => {
      const canvas = canvasRef.current;
      const ctx = canvas.getContext("2d");
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const result = fullAnalysis(data.data, canvas.width, canvas.height, mode);
      setAnalysis(result);
      setManualOverrides({});
      setAnalyzing(false);
    }, 50);
  }, [image]);

  const getCheck = (id) => {
    if (manualOverrides[id]) return manualOverrides[id];
    return analysis?.checks?.[id] || null;
  };

  const setManual = (id, status) => {
    setManualOverrides(prev => ({
      ...prev,
      [id]: { status, score: status === "pass" ? 100 : status === "warning" ? 50 : 0, detail: `Ocena reczna: ${STATUS[status].label}`, manual: true }
    }));
  };

  const overallScore = () => {
    let tw = 0, ws = 0, checked = 0;
    for (const def of CHECK_DEFS) {
      const r = getCheck(def.id);
      if (r && r.status !== "unchecked") {
        tw += def.weight;
        ws += (r.score / 100) * def.weight;
        checked++;
      }
    }
    return { score: tw > 0 ? Math.round(ws / tw * 100) : null, checked, total: CHECK_DEFS.length };
  };

  const ov = overallScore();
  const scoreColor = (s) => s === null ? "#6b7280" : s >= 90 ? "#059669" : s >= 70 ? "#d97706" : s >= 50 ? "#ea580c" : "#dc2626";
  const scoreLabel = (s) => s === null ? "Czeka na analize" : s >= 90 ? "ZGODNE Z CI" : s >= 70 ? "DROBNE UWAGI" : s >= 50 ? "WYMAGA POPRAWEK" : "NIEZGODNE Z CI";

  const cats = CHECK_DEFS.reduce((a, c) => { (a[c.category] = a[c.category] || []).push(c); return a; }, {});

  const s = { card: { background: "white", borderRadius: 12, padding: 20, boxShadow: "0 2px 8px rgba(0,30,80,0.08)", marginBottom: 16 } };

  // Logo VW Samochody Dostawcze (inline SVG, dziedziczy kolor z parenta przez currentColor)
  const LogoVW = ({ height = 44 }) => (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 178.39 226.31" fill="currentColor" style={{ height, width: "auto", flexShrink: 0 }} aria-label="Volkswagen Samochody Dostawcze">
      <path d="M88.73,128.94c-33.6,0-61.17-27.75-61.17-61.35,0-7.55,1.32-14.73,3.87-21.43l35.78,72.02c.47.95,1.04,1.7,2.17,1.7s1.76-.77,2.17-1.7l16.42-36.91c.19-.38.38-.76.76-.76s.57.38.76.76l16.43,36.91c.42.93,1.04,1.7,2.17,1.7s1.69-.75,2.17-1.7l35.78-72.02c2.55,6.71,3.87,13.88,3.87,21.43,0,33.61-27.57,61.35-61.17,61.35M88.73,53.71c-.38,0-.57-.38-.76-.76l-19.26-43.24c6.23-2.26,13.03-3.49,20.01-3.49s13.78,1.23,20.01,3.49l-19.26,43.24c-.19.38-.38.76-.76.76M69.19,98.08c-.38,0-.57-.38-.76-.76l-31.15-62.77c5.57-8.49,13.03-15.67,21.99-20.68l22.37,49.84c.38.94.95,1.13,1.7,1.13h10.76c.76,0,1.32-.19,1.7-1.13l22.37-49.84c8.97,5,16.43,12.17,21.99,20.68l-31.15,62.77c-.19.38-.38.76-.76.76s-.56-.38-.76-.76l-11.7-26.81c-.38-.95-.94-1.13-1.7-1.13h-10.76c-.76,0-1.32.19-1.7,1.13l-11.71,26.81c-.19.38-.38.76-.75.76M88.73,135.18c37.38,0,67.59-30.21,67.59-67.59S126.11,0,88.73,0,21.14,30.2,21.14,67.59s30.21,67.59,67.59,67.59"/>
      <path d="M1.45,186.98c1.41.87,4.22,1.91,6.3,1.91,2.51,0,3.75-.97,3.75-2.88,0-1.47-.84-2.08-3.21-2.88l-2.44-.8c-3.62-1.17-5.39-3.42-5.39-6.33,0-4.15,2.85-6.96,8.27-6.96,1.84,0,4.62.57,6.73,1.64l-1.4,3.71c-1.65-.8-3.88-1.44-5.32-1.44-2.51,0-3.52,1.04-3.52,2.65,0,1.17.51,2.04,2.34,2.61l2.38.77c4.28,1.34,6.33,3.18,6.33,6.63,0,4.49-3.25,7.2-8.51,7.2-2.81,0-5.86-1.1-7.73-2.17l1.45-3.65Z"/>
      <path d="M27.13,185.34c-2.98,0-4.12.77-4.12,1.97,0,1.34.77,1.94,2.14,1.94,1.17,0,2.75-.44,3.68-1.11v-2.81h-1.7ZM33.26,188.79c0,.5.03.6.54.6h1.17v3.08c-.71.13-1.37.23-2.35.23-1.74,0-2.65-.67-3.21-1.91h-.06c-1.07.9-3.21,2.01-5.19,2.01-3.62,0-5.46-2.14-5.46-5.09,0-3.59,2.27-5.29,7.97-5.29h2.17v-.74c0-2.01-1.78-2.31-2.75-2.31-1.78,0-3.78.47-5.36,1.17l-1.07-3.45c1.71-.77,4.15-1.44,6.66-1.44,4.66,0,6.93,2.38,6.93,6.53v6.59h0Z"/>
      <path d="M41.6,176.17l.57,1.58h.1c.94-.84,2.61-2.07,5.19-2.07,2.38,0,3.95.9,4.92,2.48h.07c1-.84,2.58-2.48,5.89-2.48,3.91,0,5.92,2.58,5.92,6.47v10.18h-4.52v-9.71c0-2.11-.67-3.21-2.81-3.21-1.61,0-2.85.9-3.65,1.54.1.37.13.81.13,1.21v10.18h-4.52v-9.71c0-2.04-.71-3.21-2.85-3.21-1.61,0-2.75.8-3.52,1.37v11.55h-4.52v-16.14h3.58Z"/>
      <path d="M76.06,189.09c2.38,0,3.92-1.61,3.92-4.85s-1.54-4.86-3.92-4.86-3.88,1.61-3.88,4.86c0,3.25,1.57,4.85,3.88,4.85M76.06,192.81c-5.53,0-8.51-3.89-8.51-8.57s2.98-8.57,8.51-8.57,8.54,3.88,8.54,8.57-2.92,8.57-8.54,8.57"/>
      <path d="M95.78,175.67c1.97,0,3.95.57,5.02.97l-.9,3.45c-.94-.3-2.14-.7-3.58-.7-2.44,0-4.49,1.34-4.49,4.85s1.97,4.85,4.49,4.85c1.44,0,2.65-.4,3.58-.7l.9,3.45c-1.07.4-3.05.97-5.02.97-5.49,0-8.57-3.35-8.57-8.57s3.08-8.57,8.57-8.57"/>
      <path d="M115.07,192.31v-9.71c0-2.04-.9-3.21-2.88-3.21-1.64,0-2.81.87-3.48,1.54v11.38h-4.52v-23.44h4.52v8.64h.06c.88-.81,2.68-1.84,4.82-1.84,3.85,0,5.99,2.61,5.99,6.5v10.15h-4.52Z"/>
      <path d="M131.38,189.09c2.38,0,3.91-1.61,3.91-4.85s-1.54-4.86-3.91-4.86-3.89,1.61-3.89,4.86,1.58,4.85,3.89,4.85M131.38,192.81c-5.53,0-8.51-3.89-8.51-8.57s2.98-8.57,8.51-8.57,8.54,3.88,8.54,8.57-2.91,8.57-8.54,8.57"/>
      <path d="M154.28,180.35c-.9-.54-2.07-.97-3.25-.97-2.68,0-3.85,1.97-3.85,4.85s1.17,4.85,3.85,4.85c1.17,0,2.34-.43,3.25-.97v-7.76ZM158.8,168.87v23.44h-3.35l-.64-1.44h-.07c-1.17.84-2.71,1.94-5.12,1.94-4.66,0-7.07-3.88-7.07-8.57s2.41-8.57,7.07-8.57c2.24,0,3.61.97,4.59,1.67h.07v-8.47h4.52Z"/>
      <path d="M178.39,176.5l-6.93,17.78c-1.44,3.62-3.65,5.16-6.46,5.16-1.07,0-1.88-.13-2.65-.3v-3.58c.77.13,1.71.16,2.08.16,1.44,0,2.24-.47,2.75-1.78l.67-1.81-6.5-15.64v-.33h4.69l3.88,10.98h.1l3.68-10.98h4.69v.34Z"/>
      <path d="M13.97,221.91c5.89,0,7.23-2.34,7.23-7.5s-1.34-7.5-7.23-7.5h-2.05v15h2.05ZM7.27,203.03h7.13c8.54,0,11.65,4.02,11.65,11.39s-3.11,11.38-11.65,11.38h-7.13v-22.77Z"/>
      <path d="M37.53,222.58c2.38,0,3.92-1.61,3.92-4.85s-1.54-4.85-3.92-4.85-3.88,1.61-3.88,4.85c0,3.25,1.57,4.85,3.88,4.85M37.53,226.3c-5.53,0-8.51-3.89-8.51-8.57s2.98-8.57,8.51-8.57,8.54,3.88,8.54,8.57c0,4.68-2.92,8.57-8.54,8.57"/>
      <path d="M49.62,221.51c1.58.8,3.42,1.37,5.19,1.37s2.55-.54,2.55-1.58c0-.97-.77-1.34-2.2-1.71l-2.11-.5c-2.24-.54-4.39-1.81-4.39-4.76,0-3.18,2.51-5.19,6.7-5.19,2.44,0,4.15.4,6.02,1.17l-1.24,3.21c-1.44-.54-3.08-.97-4.65-.97-1.71,0-2.44.5-2.44,1.47s.74,1.27,2.07,1.64l2.04.5c2.58.64,4.59,1.97,4.59,4.82,0,3.35-2.68,5.29-6.79,5.29-2.78,0-4.76-.57-6.66-1.54l1.34-3.25Z"/>
      <path d="M71.22,205.91v3.75h4.62v3.45h-4.62v7.64c0,1.17.61,1.84,1.91,1.84.77,0,1.84-.23,2.62-.47v3.68c-.67.17-2.21.5-3.79.5-3.58,0-5.26-1.48-5.26-4.72v-8.47h-2.94v-2.45l2.94-1.01v-3.75h4.52Z"/>
      <path d="M86.6,218.83c-2.98,0-4.12.77-4.12,1.97,0,1.34.77,1.94,2.14,1.94,1.17,0,2.75-.44,3.68-1.11v-2.81h-1.7ZM92.73,222.28c0,.5.03.61.54.61h1.17v3.08c-.71.13-1.37.23-2.35.23-1.74,0-2.65-.67-3.21-1.91h-.06c-1.07.9-3.21,2.01-5.19,2.01-3.62,0-5.46-2.14-5.46-5.09,0-3.59,2.27-5.29,7.96-5.29h2.17v-.74c0-2.01-1.78-2.31-2.75-2.31-1.78,0-3.78.47-5.36,1.17l-1.07-3.45c1.71-.77,4.15-1.44,6.66-1.44,4.66,0,6.93,2.38,6.93,6.53v6.6h0Z"/>
      <path d="M132.28,209.16c1.97,0,3.95.57,5.02.97l-.9,3.45c-.94-.3-2.14-.7-3.58-.7-2.45,0-4.49,1.34-4.49,4.85s1.98,4.85,4.49,4.85c1.44,0,2.64-.4,3.58-.7l.9,3.45c-1.07.4-3.05.97-5.02.97-5.49,0-8.57-3.35-8.57-8.57s3.08-8.57,8.57-8.57"/>
      <path d="M166.78,216.22c.03-.17.03-.33.03-.5,0-1.81-.84-3.28-3.38-3.28-2.27,0-3.42,1.84-3.52,3.79h6.87ZM159.91,219.03c.16,2.28,1.64,3.65,4.05,3.65,1.87,0,3.58-.44,5.15-1.01l1.04,3.25c-1.61.77-3.95,1.37-6.53,1.37-5.59,0-8.3-3.85-8.3-8.61s2.81-8.54,8.07-8.54,7.54,3.18,7.54,6.96c0,1.04-.13,2.34-.23,2.91h-10.79Z"/>
      <polygon points="117.72 209.66 114.75 220.84 114.68 220.84 111.22 209.66 106.34 209.66 102.89 220.84 102.82 220.84 99.84 209.66 95.32 209.66 95.32 209.99 100.14 225.8 105.07 225.8 108.75 214.18 108.81 214.18 112.5 225.8 117.42 225.8 122.24 209.99 122.24 209.66 117.72 209.66"/>
      <polygon points="140.26 209.66 140.26 213.1 147.49 213.1 147.49 213.17 139.76 223.42 139.76 225.8 153.05 225.8 153.05 222.35 145.28 222.35 145.28 222.28 153.05 212.04 153.05 209.66 140.26 209.66"/>
    </svg>
  );

  return (
    <div style={{ fontFamily: "'VW Head', system-ui, sans-serif", background: "#f0ede8", minHeight: "100vh", color: "#001e50" }}>
      {/* HEADER */}
      <div style={{ background: "#001e50", color: "white", padding: "18px 28px", display: "flex", alignItems: "center", gap: 18 }}>
        <LogoVW height={52} />
        <div style={{ flex: 1, paddingLeft: 6 }}>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, letterSpacing: "-0.01em" }}>Brand Checker</h1>
          <p style={{ margin: "2px 0 0", fontSize: 12, opacity: 0.65, fontWeight: 400 }}>Kontrola zgodno&#347;ci materia&#322;&oacute;w marketingowych z CI</p>
        </div>
      </div>

      <div style={{ maxWidth: 1400, margin: "0 auto", padding: "20px 28px" }}>
        <canvas ref={canvasRef} style={{ display: "none" }} />
        <input ref={fileRef} type="file" accept="image/*" onChange={handleUpload} style={{ display: "none" }} />

        {/* UPLOAD */}
        {!image && !analyzing && (
          <div onClick={() => fileRef.current?.click()} style={{ ...s.card, padding: "60px 40px", textAlign: "center", cursor: "pointer", border: "3px dashed #001e50" }}>
            <div style={{ fontSize: 44, marginBottom: 12 }}>📤</div>
            <h2 style={{ margin: "0 0 6px", fontSize: 18, fontWeight: 700 }}>Wrzu&#263; banner do analizy</h2>
            <p style={{ margin: 0, color: "#6b7280", fontSize: 13 }}>PNG, JPG, WebP</p>
          </div>
        )}

        {analyzing && (
          <div style={{ ...s.card, textAlign: "center", padding: 50 }}>
            <p style={{ fontSize: 16 }}>Analizowanie bannera...</p>
          </div>
        )}

        {image && analysis && !analyzing && (
          <>
            {/* LAYOUT MODE SELECTOR */}
            <div style={{ ...s.card, padding: "14px 20px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "#001e50" }}>Layout bannera:</div>
                <div style={{ display: "flex", gap: 8 }}>
                  {[
                    { id: "standard", label: "Standardowy", desc: "Zdjęcie + wydzielona strefa brandowa (Stage)" },
                    { id: "fullscreen", label: "Pełnoekranowy", desc: "Zdjęcie 100%, elementy brandowe na zdjęciu" },
                  ].map(m => (
                    <button
                      key={m.id}
                      onClick={() => changeLayoutMode(m.id)}
                      style={{
                        padding: "8px 18px",
                        fontSize: 13,
                        borderRadius: 6,
                        cursor: "pointer",
                        border: "2px solid #001e50",
                        background: layoutMode === m.id ? "#001e50" : "white",
                        color: layoutMode === m.id ? "white" : "#001e50",
                        fontWeight: layoutMode === m.id ? 700 : 500,
                        fontFamily: "inherit",
                      }}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: 11, color: "#6b7280", flex: 1, minWidth: 200 }}>
                  {layoutMode === "standard"
                    ? "Tryb dla klasycznych layoutów z ramką i strefą brandową (New Horizon 20 lub biała)"
                    : "Tryb dla reklam online z obrazem na pełną szerokość, gdzie logo i tekst są nałożone bezpośrednio na zdjęcie"}
                </div>
              </div>
            </div>

            {/* SCORE BAR */}
            <div style={{ ...s.card, display: "flex", alignItems: "center", gap: 24 }}>
              <div style={{ width: 90, height: 90, borderRadius: "50%", border: `5px solid ${scoreColor(ov.score)}`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <span style={{ fontSize: 26, fontWeight: 800, color: scoreColor(ov.score) }}>{ov.score !== null ? `${ov.score}%` : "?"}</span>
              </div>
              <div style={{ flex: 1 }}>
                <h2 style={{ margin: "0 0 2px", fontSize: 18, color: scoreColor(ov.score) }}>{scoreLabel(ov.score)}</h2>
                <p style={{ margin: 0, fontSize: 13, color: "#6b7280" }}>Sprawdzono {ov.checked}/{ov.total} kryteriow ({CHECK_DEFS.filter(d => d.type === "manual").length} wymaga recznej weryfikacji)</p>
                <div style={{ marginTop: 6, display: "flex", gap: 14, fontSize: 12, color: "#6b7280", flexWrap: "wrap" }}>
                  <span>📐 {imageInfo.width}x{imageInfo.height}px</span>
                  <span>📁 {imageInfo.name}</span>
                  <span>💾 {imageInfo.size} KB</span>
                  <span>🔵 Logo: {analysis.logoReqs.minLogo}-{analysis.logoReqs.maxLogo}px</span>
                  {analysis.logo.found && <span style={{ color: "#059669" }}>✅ Logo wykryte: {analysis.logo.position}</span>}
                  {!analysis.logo.found && <span style={{ color: "#dc2626" }}>❌ Logo nie wykryte!</span>}
                  {analysis.movingLine.found && <span style={{ color: "#059669" }}>✅ Ruchoma linia</span>}
                  {!analysis.movingLine.found && <span style={{ color: "#dc2626" }}>❌ Brak ruchomej linii</span>}
                </div>
              </div>
              <button onClick={() => { setImage(null); setAnalysis(null); setManualOverrides({}); setFeedback({}); setEditingNote(null); }} style={{ padding: "8px 18px", background: "#001e50", color: "white", border: "none", borderRadius: 8, cursor: "pointer", fontSize: 13 }}>
                Nowy banner
              </button>
            </div>

            {/* TABS */}
            <div style={{ display: "flex", gap: 3, marginBottom: 16 }}>
              {[
                { id: "checks", label: "Analiza CI" },
                { id: "colors", label: "Kolorystyka UI" },
                { id: "photo", label: "Fotografia" },
                { id: "detection", label: "Detekcja elementow" },
              ].map(t => (
                <button key={t.id} onClick={() => setActiveTab(t.id)} style={{
                  padding: "8px 20px", fontSize: 13, borderRadius: 6, cursor: "pointer", border: "2px solid #001e50",
                  background: activeTab === t.id ? "#001e50" : "white",
                  color: activeTab === t.id ? "white" : "#001e50",
                  fontWeight: activeTab === t.id ? 700 : 400,
                }}>{t.label}</button>
              ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "380px 1fr", gap: 16 }}>
              {/* LEFT: preview */}
              <div>
                <div style={s.card}>
                  <h3 style={{ margin: "0 0 10px", fontSize: 14 }}>Podglad</h3>
                  <div style={{ position: "relative" }}>
                    <img src={image} alt="Banner" style={{ width: "100%", borderRadius: 6, border: "1px solid #ddd", display: "block" }} />
                    {/* Red line showing detected boundary. Pionowa lub pozioma zalezy od orientacji. */}
                    {analysis.photoRegion && analysis.photoRegion.orientation === "vertical" && (
                      <div style={{
                        position: "absolute",
                        top: 0, bottom: 0,
                        left: `${((analysis.photoRegion.stageSide === "right" ? analysis.photoRegion.x2 : analysis.photoRegion.x1) / imageInfo.width) * 100}%`,
                        width: 2,
                        background: "rgba(220, 38, 38, 0.85)",
                        boxShadow: "0 0 4px rgba(220, 38, 38, 0.5)",
                        pointerEvents: "none",
                      }} />
                    )}
                    {(!analysis.photoRegion || analysis.photoRegion.orientation === "horizontal") && (
                      <div style={{
                        position: "absolute",
                        left: 0, right: 0,
                        top: `${(analysis.photoBoundary / imageInfo.height) * 100}%`,
                        height: 2,
                        background: "rgba(220, 38, 38, 0.85)",
                        boxShadow: "0 0 4px rgba(220, 38, 38, 0.5)",
                        pointerEvents: "none",
                      }} />
                    )}
                  </div>
                  <div style={{ marginTop: 8, fontSize: 11, color: "#6b7280" }}>
                    {analysis.photoRegion?.orientation === "vertical" ? (
                      <p style={{ margin: "2px 0" }}>
                        Podzial layoutu: <strong>pionowy</strong> — Stage po stronie <strong>{analysis.photoRegion.stageSide === "left" ? "lewej" : "prawej"}</strong>.
                        Zdjecie zajmuje ~{Math.round((analysis.photoRegion.x2 - analysis.photoRegion.x1) / imageInfo.width * 100)}% szerokosci.
                      </p>
                    ) : analysis.photoRegion?.orientation === "fullscreen" ? (
                      <p style={{ margin: "2px 0" }}>Tryb pelnoekranowy: zdjecie zajmuje 100% kadru.</p>
                    ) : (
                      <p style={{ margin: "2px 0" }}>
                        Podzial layoutu: <strong>poziomy</strong> — Stage na <strong>{analysis.photoRegion?.stageSide === "top" ? "gorze" : "dole"}</strong>.
                        Zdjecie zajmuje ~{Math.round(analysis.photoBoundary / imageInfo.height * 100)}% wysokosci.
                      </p>
                    )}
                    <p style={{ margin: "2px 0" }}>Powod wyboru: <code style={{ background: "#f5f0ea", padding: "1px 4px", borderRadius: 3 }}>{analysis.photoProfile?.reason || "?"}</code></p>
                    <p style={{ margin: "2px 0" }}>Stref UI (flat): {analysis.uiAnalysis.uiZones.length} blokow</p>
                  </div>

                  {/* Variance profile chart */}
                  {analysis.photoProfile?.profile?.length > 0 && (
                    <div style={{ marginTop: 12, padding: 10, background: "#f9f7f4", borderRadius: 6 }}>
                      <div style={{ fontSize: 11, fontWeight: 600, marginBottom: 4 }}>Profil obecnosci palety VW (diagnostyka)</div>
                      <div style={{ fontSize: 10, color: "#6b7280", marginBottom: 6 }}>
                        Oś X = pozycja pionowa (0% góra, 100% dół). Oś Y = % pikseli w wierszu nalezacych do palety VW (tla White, New Horizon).
                        Zdjęcie = niskie slupki, Stage = wysokie.
                      </div>
                      {(() => {
                        const profile = analysis.photoProfile.profile;
                        const chosenIdx = analysis.photoProfile.chosenIdx;
                        const maxVar = Math.max(...profile.map(p => p.variance), 1);
                        const chartH = 120;
                        const chartW = 340;
                        const barW = chartW / profile.length;
                        return (
                          <svg width={chartW} height={chartH + 20} style={{ display: "block" }}>
                            {profile.map((p, i) => {
                              const h = (p.variance / maxVar) * chartH;
                              const isChosen = i === chosenIdx;
                              return (
                                <rect
                                  key={i}
                                  x={i * barW}
                                  y={chartH - h}
                                  width={Math.max(1, barW - 0.5)}
                                  height={h}
                                  fill={isChosen ? "#dc2626" : "#3b82f6"}
                                />
                              );
                            })}
                            {chosenIdx >= 0 && (
                              <line
                                x1={chosenIdx * barW} y1={0}
                                x2={chosenIdx * barW} y2={chartH}
                                stroke="#dc2626" strokeWidth="1.5" strokeDasharray="3 3"
                              />
                            )}
                            <text x={0} y={chartH + 14} fontSize="9" fill="#6b7280">0%</text>
                            <text x={chartW / 2 - 10} y={chartH + 14} fontSize="9" fill="#6b7280">50%</text>
                            <text x={chartW - 24} y={chartH + 14} fontSize="9" fill="#6b7280">100%</text>
                            <text x={0} y={10} fontSize="9" fill="#6b7280">max: {Math.round(maxVar)}</text>
                          </svg>
                        );
                      })()}
                      <details style={{ marginTop: 6 }}>
                        <summary style={{ fontSize: 10, cursor: "pointer", color: "#6b7280" }}>Pokaz surowe dane profilu (do kopiowania)</summary>
                        <pre style={{ fontSize: 9, maxHeight: 120, overflow: "auto", background: "white", padding: 6, borderRadius: 4, marginTop: 4 }}>
{analysis.photoProfile.profile.map(p => `y=${p.y}px (${p.yPct}%)  var=${p.variance}`).join("\n")}
                        </pre>
                      </details>
                    </div>
                  )}
                </div>

                {/* Quick summary per category */}
                <div style={s.card}>
                  <h3 style={{ margin: "0 0 10px", fontSize: 14 }}>Podsumowanie</h3>
                  {Object.entries(cats).map(([cat, defs]) => {
                    const results = defs.map(d => getCheck(d.id)).filter(Boolean);
                    const fails = results.filter(r => r.status === "fail").length;
                    const warnings = results.filter(r => r.status === "warning").length;
                    const passes = results.filter(r => r.status === "pass").length;
                    const unchecked = defs.length - results.length + results.filter(r => r.status === "unchecked").length;
                    const catScore = results.length > 0 ? Math.round(results.reduce((s2, r) => s2 + r.score, 0) / results.length) : null;
                    return (
                      <div key={cat} style={{ padding: "8px 12px", marginBottom: 6, borderRadius: 6, background: "#f9f7f4", borderLeft: `3px solid ${scoreColor(catScore)}`, fontSize: 13 }}>
                        <div style={{ display: "flex", justifyContent: "space-between" }}>
                          <strong>{cat}</strong>
                          <span style={{ fontWeight: 700, color: scoreColor(catScore) }}>{catScore !== null ? `${catScore}%` : "..."}</span>
                        </div>
                        <div style={{ fontSize: 11, color: "#6b7280", marginTop: 2 }}>
                          {passes > 0 && <span style={{ color: "#059669", marginRight: 8 }}>✅{passes}</span>}
                          {warnings > 0 && <span style={{ color: "#d97706", marginRight: 8 }}>⚠️{warnings}</span>}
                          {fails > 0 && <span style={{ color: "#dc2626", marginRight: 8 }}>❌{fails}</span>}
                          {unchecked > 0 && <span style={{ color: "#6b7280" }}>⬜{unchecked}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* RIGHT: detail panels */}
              <div>
                {/* CHECKS TAB */}
                {activeTab === "checks" && (
                  <div style={s.card}>
                    <h3 style={{ margin: "0 0 4px", fontSize: 15 }}>Analiza zgodnosci z CI</h3>
                    <p style={{ margin: "0 0 14px", fontSize: 12, color: "#6b7280" }}>Zielone = automatycznie wykryte. Szare = wymaga recznej oceny. Kliknij przyciski aby ocenic.</p>

                    {Object.entries(cats).map(([cat, defs]) => (
                      <div key={cat} style={{ marginBottom: 16 }}>
                        <h4 style={{ margin: "0 0 8px", fontSize: 13, color: "#001e50", borderBottom: "1px solid #e5e7eb", paddingBottom: 4 }}>{cat}</h4>
                        {defs.map((def) => {
                          const r = getCheck(def.id);
                          const st = r ? STATUS[r.status] : STATUS.unchecked;
                          return (
                            <div key={def.id} style={{
                              padding: "10px 14px", marginBottom: 6, borderRadius: 8,
                              background: st.bg, border: `1px solid ${st.border}`,
                            }}>
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                                <div style={{ flex: 1 }}>
                                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                                    {st.icon} {def.name}
                                    <span style={{ fontSize: 11, fontWeight: 400, color: "#6b7280", marginLeft: 6 }}>waga: {def.weight}</span>
                                    {r?.manual && <span style={{ fontSize: 10, color: "#6b7280", marginLeft: 4 }}>(reczna)</span>}
                                  </div>
                                  <p style={{ margin: "3px 0 0", fontSize: 11, color: "#4b5563" }}>{def.desc}</p>
                                  {r?.detail && <p style={{ margin: "3px 0 0", fontSize: 11, fontStyle: "italic", color: st.color }}>{r.detail}</p>}
                                </div>
                                {r && r.status !== "unchecked" && (
                                  <span style={{ fontSize: 15, fontWeight: 800, color: scoreColor(r.score), marginLeft: 8, flexShrink: 0 }}>{r.score}%</span>
                                )}
                              </div>
                              {/* Feedback buttons: user validates detection accuracy */}
                              <div style={{ marginTop: 8 }}>
                                <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                                  <span style={{ fontSize: 10, color: "#6b7280", marginRight: 4 }}>Twoja ocena:</span>
                                  <button onClick={() => setFeedback(prev => ({ ...prev, [def.id]: { correct: true, note: prev[def.id]?.note || "" } }))} style={{
                                    padding: "3px 14px", fontSize: 11, borderRadius: 5, cursor: "pointer",
                                    border: "1px solid #059669",
                                    background: feedback[def.id]?.correct === true ? "#059669" : "white",
                                    color: feedback[def.id]?.correct === true ? "white" : "#059669",
                                    fontWeight: feedback[def.id]?.correct === true ? 700 : 400,
                                  }}>👍 Dobrze wykryto</button>
                                  <button onClick={() => { setFeedback(prev => ({ ...prev, [def.id]: { correct: false, note: prev[def.id]?.note || "" } })); setEditingNote(def.id); setNoteText(feedback[def.id]?.note || ""); }} style={{
                                    padding: "3px 14px", fontSize: 11, borderRadius: 5, cursor: "pointer",
                                    border: "1px solid #dc2626",
                                    background: feedback[def.id]?.correct === false ? "#dc2626" : "white",
                                    color: feedback[def.id]?.correct === false ? "white" : "#dc2626",
                                    fontWeight: feedback[def.id]?.correct === false ? 700 : 400,
                                  }}>👎 Do poprawy</button>
                                  {feedback[def.id] && (
                                    <button onClick={() => setFeedback(prev => { const n = {...prev}; delete n[def.id]; return n; })} style={{
                                      padding: "3px 8px", fontSize: 10, borderRadius: 5, cursor: "pointer",
                                      border: "1px solid #d1d5db", background: "white", color: "#6b7280"
                                    }}>✕</button>
                                  )}
                                </div>
                                {/* Note input when marked as "Do poprawy" */}
                                {feedback[def.id]?.correct === false && editingNote === def.id && (
                                  <div style={{ display: "flex", gap: 4, marginTop: 6 }}>
                                    <input
                                      type="text" placeholder="Co jest zle? Opisz krotko..."
                                      value={noteText}
                                      onChange={e => setNoteText(e.target.value)}
                                      style={{ flex: 1, padding: "4px 10px", fontSize: 11, borderRadius: 5, border: "1px solid #d1d5db" }}
                                    />
                                    <button onClick={() => { setFeedback(prev => ({ ...prev, [def.id]: { ...prev[def.id], note: noteText } })); setEditingNote(null); }} style={{
                                      padding: "4px 12px", fontSize: 11, borderRadius: 5, cursor: "pointer",
                                      border: "none", background: "#001e50", color: "white"
                                    }}>Zapisz</button>
                                  </div>
                                )}
                                {/* Show saved note */}
                                {feedback[def.id]?.correct === false && feedback[def.id]?.note && editingNote !== def.id && (
                                  <div style={{ marginTop: 4, fontSize: 11, color: "#dc2626", fontStyle: "italic", cursor: "pointer" }} onClick={() => { setEditingNote(def.id); setNoteText(feedback[def.id]?.note || ""); }}>
                                    📝 {feedback[def.id].note} <span style={{ color: "#6b7280" }}>(kliknij aby edytowac)</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ))}

                    {/* Feedback summary */}
                    {Object.keys(feedback).length > 0 && (
                      <div style={{ marginTop: 16, padding: 16, borderRadius: 8, background: "#f5f0ea", border: "1px solid #d6ccbf" }}>
                        <h4 style={{ margin: "0 0 8px", fontSize: 14 }}>Podsumowanie Twojego feedbacku ({Object.keys(feedback).length}/{CHECK_DEFS.length})</h4>
                        <div style={{ display: "flex", gap: 16, marginBottom: 10 }}>
                          <span style={{ fontSize: 13, color: "#059669", fontWeight: 600 }}>👍 Dobrze: {Object.values(feedback).filter(f => f.correct).length}</span>
                          <span style={{ fontSize: 13, color: "#dc2626", fontWeight: 600 }}>👎 Do poprawy: {Object.values(feedback).filter(f => !f.correct).length}</span>
                        </div>
                        {Object.entries(feedback).filter(([, f]) => !f.correct).length > 0 && (
                          <div>
                            <h5 style={{ margin: "0 0 6px", fontSize: 12, color: "#dc2626" }}>Elementy do poprawy:</h5>
                            {Object.entries(feedback).filter(([, f]) => !f.correct).map(([id, f]) => {
                              const def = CHECK_DEFS.find(d => d.id === id);
                              return (
                                <div key={id} style={{ padding: "4px 10px", marginBottom: 3, borderRadius: 4, background: "#fef2f2", fontSize: 12 }}>
                                  <strong>{def?.name || id}</strong>{f.note ? `: ${f.note}` : ""}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* COLORS TAB */}
                {activeTab === "colors" && (
                  <div style={s.card}>
                    <h3 style={{ margin: "0 0 4px", fontSize: 15 }}>Kolorystyka stref brandowych (UI)</h3>
                    <p style={{ margin: "0 0 14px", fontSize: 12, color: "#6b7280" }}>
                      Analiza obejmuje WYLACZNIE strefy UI (tlo, ramki, tekst). Zdjecie jest analizowane osobno w zakladce "Fotografia".
                    </p>

                    {analysis.uiAnalysis.uiColors.map((c, i) => (
                      <div key={i} style={{
                        display: "flex", alignItems: "center", gap: 10, padding: "7px 12px", marginBottom: 4, borderRadius: 6,
                        background: c.vwMatch ? "#f0fdf4" : "#fef2f2",
                        border: `1px solid ${c.vwMatch ? "#bbf7d0" : "#fecaca"}`,
                      }}>
                        <div style={{ width: 28, height: 28, borderRadius: 5, background: c.hex, border: "1px solid #ccc", flexShrink: 0 }} />
                        <div style={{ flex: 1, fontSize: 12 }}>
                          <span style={{ fontWeight: 600 }}>{c.hex.toUpperCase()}</span>
                          <span style={{ color: "#6b7280", marginLeft: 6 }}>({c.percentage}% stref UI)</span>
                          {c.vwMatch ? (
                            <span style={{ color: "#059669", marginLeft: 8 }}>✅ {c.vwMatch.name} (odl: {c.vwMatch.distance.toFixed(0)})</span>
                          ) : (
                            <span style={{ color: "#dc2626", marginLeft: 8 }}>❌ Spoza palety VW</span>
                          )}
                        </div>
                      </div>
                    ))}

                    <div style={{ marginTop: 16, padding: 12, background: "#f5f0ea", borderRadius: 8 }}>
                      <h4 style={{ margin: "0 0 6px", fontSize: 12 }}>Paleta kolorow VW CI:</h4>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                        {Object.entries(ALL_VW).map(([name, c]) => (
                          <div key={name} style={{ display: "flex", alignItems: "center", gap: 3, fontSize: 10, padding: "2px 6px", background: "white", borderRadius: 3 }}>
                            <div style={{ width: 12, height: 12, borderRadius: 2, background: c.hex, border: "1px solid #ccc" }} />
                            {name}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* PHOTO TAB */}
                {activeTab === "photo" && (
                  <div style={s.card}>
                    <h3 style={{ margin: "0 0 4px", fontSize: 15 }}>Analiza fotografii</h3>
                    <p style={{ margin: "0 0 14px", fontSize: 12, color: "#6b7280" }}>
                      Zgodnosc zdjecia z wytycznymi kolorystycznymi i jakosciowymi CI VW.
                    </p>

                    {/* Photo stats */}
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 8, marginBottom: 16 }}>
                      {[
                        { label: "Jasnosc", value: `${analysis.photo.brightness.toFixed(0)}/255`, ok: analysis.photo.brightness > 80 },
                        { label: "Kontrast", value: `${analysis.photo.contrast.toFixed(0)}`, ok: analysis.photo.contrast > 100 },
                        { label: "Saturacja", value: `${(analysis.photo.saturation * 100).toFixed(0)}%`, ok: analysis.photo.saturation < 0.6 },
                        { label: "Stosunek foto/layout", value: `${Math.round(analysis.photoBoundary / imageInfo.height * 100)}%`, ok: true },
                      ].map((m, i) => (
                        <div key={i} style={{ padding: "10px 12px", borderRadius: 8, background: m.ok ? "#f0fdf4" : "#fef2f2", textAlign: "center", border: `1px solid ${m.ok ? "#bbf7d0" : "#fecaca"}` }}>
                          <div style={{ fontSize: 18, fontWeight: 700, color: m.ok ? "#059669" : "#dc2626" }}>{m.value}</div>
                          <div style={{ fontSize: 11, color: "#6b7280" }}>{m.label}</div>
                        </div>
                      ))}
                    </div>

                    {/* Color profile */}
                    <h4 style={{ margin: "0 0 8px", fontSize: 13 }}>Profil kolorystyczny zdjecia (vs CI)</h4>
                    <div style={{ display: "flex", gap: 4, marginBottom: 16, height: 24, borderRadius: 6, overflow: "hidden" }}>
                      {(() => {
                        const p = analysis.photo.colorProfile;
                        const tot = p.digitalCobalt + p.newHorizon + p.amber + p.other || 1;
                        return [
                          { name: "Digital Cobalt", pct: p.digitalCobalt/tot*100, color: "#11192e" },
                          { name: "New Horizon", pct: p.newHorizon/tot*100, color: "#ad9985" },
                          { name: "Amber", pct: p.amber/tot*100, color: "#f08203" },
                          { name: "Inne", pct: p.other/tot*100, color: "#d1d5db" },
                        ].map((seg, i) => (
                          <div key={i} title={`${seg.name}: ${seg.pct.toFixed(1)}%`} style={{ width: `${seg.pct}%`, background: seg.color, minWidth: seg.pct > 0.5 ? 2 : 0 }} />
                        ));
                      })()}
                    </div>
                    <div style={{ display: "flex", gap: 12, marginBottom: 16, fontSize: 11, color: "#6b7280" }}>
                      <span><span style={{ display: "inline-block", width: 10, height: 10, background: "#11192e", borderRadius: 2, marginRight: 3 }}/>Digital Cobalt</span>
                      <span><span style={{ display: "inline-block", width: 10, height: 10, background: "#ad9985", borderRadius: 2, marginRight: 3 }}/>New Horizon</span>
                      <span><span style={{ display: "inline-block", width: 10, height: 10, background: "#f08203", borderRadius: 2, marginRight: 3 }}/>Amber</span>
                      <span><span style={{ display: "inline-block", width: 10, height: 10, background: "#d1d5db", borderRadius: 2, marginRight: 3 }}/>Inne</span>
                    </div>

                    {/* Issues & positives */}
                    {analysis.photo.positives.length > 0 && (
                      <div style={{ marginBottom: 12 }}>
                        <h4 style={{ margin: "0 0 6px", fontSize: 13, color: "#059669" }}>Zgodne z wytycznymi:</h4>
                        {analysis.photo.positives.map((p, i) => (
                          <div key={i} style={{ padding: "4px 10px", marginBottom: 3, borderRadius: 4, background: "#f0fdf4", fontSize: 12, color: "#059669" }}>✅ {p}</div>
                        ))}
                      </div>
                    )}
                    {analysis.photo.issues.length > 0 && (
                      <div>
                        <h4 style={{ margin: "0 0 6px", fontSize: 13, color: "#dc2626" }}>Problemy:</h4>
                        {analysis.photo.issues.map((p, i) => (
                          <div key={i} style={{ padding: "4px 10px", marginBottom: 3, borderRadius: 4, background: "#fef2f2", fontSize: 12, color: "#dc2626" }}>❌ {p}</div>
                        ))}
                      </div>
                    )}

                    <div style={{ marginTop: 16, padding: 10, background: "#f5f0ea", borderRadius: 6, fontSize: 11, color: "#6b7280" }}>
                      <strong>Wytyczne CI dot. zdjec:</strong> Spektrum kolorow od ciemnoniebieskiego (Digital Cobalt) przez tony ziemi (New Horizon) po bursztyn (Amber).
                      Cieple swiatlo kontrastuje z niebieskimi tonami w cieniach. Naturalne, organiczne przetwarzanie.
                      Brak znieksztalcen obiektywem szerokokatnym, brak rozpraszajacych elementow, wyrazne skupienie na produkcie.
                    </div>
                  </div>
                )}

                {/* DETECTION TAB */}
                {activeTab === "detection" && (
                  <div style={s.card}>
                    <h3 style={{ margin: "0 0 14px", fontSize: 15 }}>Automatyczna detekcja elementow</h3>

                    {/* Logo */}
                    <div style={{ padding: 14, marginBottom: 10, borderRadius: 8, background: analysis.logo.found ? "#f0fdf4" : "#fef2f2", border: `1px solid ${analysis.logo.found ? "#bbf7d0" : "#fecaca"}` }}>
                      <h4 style={{ margin: "0 0 4px", fontSize: 14 }}>{analysis.logo.found ? "✅" : "❌"} Logo VW</h4>
                      {analysis.logo.details.map((d, i) => <p key={i} style={{ margin: "2px 0", fontSize: 12 }}>{d}</p>)}
                      {analysis.logo.found && <p style={{ margin: "4px 0 0", fontSize: 12, color: "#6b7280" }}>Szacowany rozmiar: ~{analysis.logo.estimatedSize}px (wymagany: {analysis.logoReqs.minLogo}-{analysis.logoReqs.maxLogo}px)</p>}
                    </div>

                    {/* Moving line */}
                    <div style={{ padding: 14, marginBottom: 10, borderRadius: 8, background: analysis.movingLine.found ? "#f0fdf4" : "#fef2f2", border: `1px solid ${analysis.movingLine.found ? "#bbf7d0" : "#fecaca"}` }}>
                      <h4 style={{ margin: "0 0 4px", fontSize: 14 }}>{analysis.movingLine.found ? "✅" : "❌"} Ruchoma linia</h4>
                      {analysis.movingLine.details.map((d, i) => <p key={i} style={{ margin: "2px 0", fontSize: 12 }}>{d}</p>)}
                    </div>

                    {/* Eye-catcher */}
                    <div style={{ padding: 14, marginBottom: 10, borderRadius: 8, background: "#f9fafb", border: "1px solid #e5e7eb" }}>
                      <h4 style={{ margin: "0 0 4px", fontSize: 14 }}>{analysis.eyecatcher.found ? "🔶" : "⬜"} Eye-catcher</h4>
                      {analysis.eyecatcher.found ? (
                        <>
                          {analysis.eyecatcher.details.map((d, i) => <p key={i} style={{ margin: "2px 0", fontSize: 12 }}>{d}</p>)}
                          <p style={{ margin: "2px 0", fontSize: 12, color: "#6b7280" }}>Liczba: {analysis.eyecatcher.count} (max dozwolone: 1)</p>
                        </>
                      ) : (
                        <p style={{ margin: "2px 0", fontSize: 12, color: "#6b7280" }}>Brak eye-catchera (element opcjonalny)</p>
                      )}
                    </div>

                    {/* Zone map info */}
                    <div style={{ padding: 14, borderRadius: 8, background: "#f5f0ea", border: "1px solid #e5e7eb" }}>
                      <h4 style={{ margin: "0 0 4px", fontSize: 14 }}>Mapa stref</h4>
                      <p style={{ margin: "2px 0", fontSize: 12 }}>Calkowita liczba blokow analizy: {analysis.zones.length}</p>
                      <p style={{ margin: "2px 0", fontSize: 12 }}>Bloki plaskie (UI): {analysis.uiAnalysis.uiZones.length} ({(analysis.uiAnalysis.uiZones.length / analysis.zones.length * 100).toFixed(0)}%)</p>
                      <p style={{ margin: "2px 0", fontSize: 12 }}>Bloki fotograficzne: {analysis.uiAnalysis.photoZones.length} ({(analysis.uiAnalysis.photoZones.length / analysis.zones.length * 100).toFixed(0)}%)</p>
                      <p style={{ margin: "2px 0", fontSize: 12 }}>Granica foto/UI: {analysis.photoBoundary}px ({Math.round(analysis.photoBoundary / imageInfo.height * 100)}% wysokosci)</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}


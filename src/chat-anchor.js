"use strict";

const COMPACT_WIDTH = 368;
const COMPACT_MIN_HEIGHT = 50;
const COMPACT_MAX_HEIGHT = 116;

const EXPANDED_DEFAULT_WIDTH = 440;
const EXPANDED_DEFAULT_HEIGHT = 520;
const EXPANDED_MIN_WIDTH = 360;
const EXPANDED_MIN_HEIGHT = 320;
const EXPANDED_MAX_WIDTH = 720;
const EXPANDED_MAX_HEIGHT = 800;

const PET_GAP = 14;
const EDGE_MARGIN = 10;

function toRect(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (Number.isFinite(raw.left) && Number.isFinite(raw.top) && Number.isFinite(raw.right) && Number.isFinite(raw.bottom)) {
    const width = raw.right - raw.left;
    const height = raw.bottom - raw.top;
    if (width <= 0 || height <= 0) return null;
    return { x: Math.round(raw.left), y: Math.round(raw.top), width: Math.round(width), height: Math.round(height) };
  }
  if (Number.isFinite(raw.x) && Number.isFinite(raw.y) && Number.isFinite(raw.width) && Number.isFinite(raw.height)) {
    if (raw.width <= 0 || raw.height <= 0) return null;
    return { x: Math.round(raw.x), y: Math.round(raw.y), width: Math.round(raw.width), height: Math.round(raw.height) };
  }
  return null;
}

function rectsOverlap(a, b, pad = 0) {
  if (!a || !b) return false;
  return a.x < b.x + b.width + pad
    && b.x < a.x + a.width + pad
    && a.y < b.y + b.height + pad
    && b.y < a.y + a.height + pad;
}

function clamp(val, min, max) {
  if (max < min) return min;
  return Math.max(min, Math.min(val, max));
}

function clampToWorkArea(rect, workArea, margin = EDGE_MARGIN) {
  const maxW = Math.max(240, workArea.width - margin * 2);
  const maxH = Math.max(48, workArea.height - margin * 2);
  const width = Math.round(Math.min(rect.width, maxW));
  const height = Math.round(Math.min(rect.height, maxH));
  const minX = workArea.x + margin;
  const maxX = workArea.x + workArea.width - margin - width;
  const minY = workArea.y + margin;
  const maxY = workArea.y + workArea.height - margin - height;
  return {
    x: Math.round(clamp(rect.x, minX, maxX)),
    y: Math.round(clamp(rect.y, minY, maxY)),
    width,
    height,
  };
}

// Anchors the Companion Chat Panel strictly outside the pet's visible hitbox
// (avoiding both the character sprite and any visible hover halo panel) while
// keeping the panel cleanly inside the active display's workArea (Dock + menu bar safe).
function computeCompanionBounds({
  petHitRect,
  workArea,
  panelWidth,
  panelHeight,
  haloBounds = null,
  customOffset = null,
}) {
  const area = toRect(workArea) || { x: 0, y: 25, width: 1280, height: 800 };
  const width = Math.round(Math.max(240, Number(panelWidth) || COMPACT_WIDTH));
  const height = Math.round(Math.max(COMPACT_MIN_HEIGHT, Number(panelHeight) || COMPACT_MIN_HEIGHT));
  const pet = toRect(petHitRect);
  const halo = toRect(haloBounds);

  if (!pet) {
    return {
      ...clampToWorkArea({
        x: area.x + area.width - width - EDGE_MARGIN * 2,
        y: area.y + area.height - height - EDGE_MARGIN * 2,
        width,
        height,
      }, area),
      side: "fallback",
    };
  }

  if (customOffset && Number.isFinite(customOffset.dx) && Number.isFinite(customOffset.dy)) {
    const custom = clampToWorkArea({
      x: pet.x + customOffset.dx,
      y: pet.y + customOffset.dy,
      width,
      height,
    }, area);
    if (!rectsOverlap(custom, pet, 4)) {
      return { ...custom, side: "custom" };
    }
  }

  const petCenterX = pet.x + pet.width / 2;
  const areaCenterX = area.x + area.width / 2;
  const petOnRight = petCenterX >= areaCenterX;

  // Align panel bottom with pet bottom so expanded mode grows naturally upward
  // beside the pet while compact mode sits snugly beside the pet's lower half.
  const alignedY = pet.y + pet.height - height;

  const candidates = {
    left: {
      side: "left",
      raw: { x: pet.x - PET_GAP - width, y: alignedY, width, height },
      fitsHorizontally: pet.x - PET_GAP - width >= area.x + EDGE_MARGIN,
    },
    right: {
      side: "right",
      raw: { x: pet.x + pet.width + PET_GAP, y: alignedY, width, height },
      fitsHorizontally: pet.x + pet.width + PET_GAP + width <= area.x + area.width - EDGE_MARGIN,
    },
    above: {
      side: "above",
      raw: {
        x: petOnRight ? pet.x + pet.width - width : pet.x,
        y: pet.y - PET_GAP - height,
        width,
        height,
      },
      fitsVertically: pet.y - PET_GAP - height >= area.y + EDGE_MARGIN,
    },
    below: {
      side: "below",
      raw: {
        x: petOnRight ? pet.x + pet.width - width : pet.x,
        y: pet.y + pet.height + PET_GAP,
        width,
        height,
      },
      fitsVertically: pet.y + pet.height + PET_GAP + height <= area.y + area.height - EDGE_MARGIN,
    },
  };

  const order = petOnRight
    ? [candidates.left, candidates.above, candidates.right, candidates.below]
    : [candidates.right, candidates.above, candidates.left, candidates.below];

  // Pass 1: clean fit avoiding BOTH pet hitbox and visible halo panel.
  for (const c of order) {
    const clamped = clampToWorkArea(c.raw, area);
    const clearOfPet = !rectsOverlap(clamped, pet, 4);
    const clearOfHalo = !halo || !rectsOverlap(clamped, halo, 0);
    if (clearOfPet && clearOfHalo) {
      return { ...clamped, side: c.side };
    }
  }

  // Pass 2: clean fit avoiding pet hitbox (highest priority so hitWin never steals clicks).
  for (const c of order) {
    const clamped = clampToWorkArea(c.raw, area);
    if (!rectsOverlap(clamped, pet, 4)) {
      return { ...clamped, side: c.side };
    }
  }

  // Pass 3: extreme small viewport fallback — pick the side with smallest overlap.
  return { ...clampToWorkArea(order[0].raw, area), side: order[0].side };
}

module.exports = {
  COMPACT_WIDTH,
  COMPACT_MIN_HEIGHT,
  COMPACT_MAX_HEIGHT,
  EXPANDED_DEFAULT_WIDTH,
  EXPANDED_DEFAULT_HEIGHT,
  EXPANDED_MIN_WIDTH,
  EXPANDED_MIN_HEIGHT,
  EXPANDED_MAX_WIDTH,
  EXPANDED_MAX_HEIGHT,
  PET_GAP,
  EDGE_MARGIN,
  toRect,
  rectsOverlap,
  computeCompanionBounds,
};

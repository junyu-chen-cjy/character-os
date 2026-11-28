"use strict";

function comparable(value) {
  return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

function splitModelLabel(label) {
  const text = String(label || "").trim();
  const match = /^(.*?)\s+\((low|medium|high|thinking|max|ultra|extra high|extra)\)$|^(.*?)\s+(extra high|extra|low|medium|high|max|ultra)$/i.exec(text);
  const effort = comparable(match?.[2] || match?.[4]);
  return { model: match ? match[1] || match[3] || text : text,
    effort: ["extra", "extra high"].includes(effort) ? "xhigh" : effort };
}

function matchesModel(selection, actual) {
  if (!actual?.model) return false;
  return (!selection.model || comparable(selection.model) === comparable(actual.model))
    && (!selection.effort || comparable(selection.effort) === comparable(actual.effort));
}

module.exports = { comparable, splitModelLabel, matchesModel };

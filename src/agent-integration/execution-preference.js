"use strict";

const STRICT = "strict-background";
const PREFERRED = "background-first";
const ASSIST = "foreground-assist";
const EXECUTION_MODES = Object.freeze([STRICT, PREFERRED, ASSIST]);

function permitsForeground(mode, grant) {
  if (mode === PREFERRED) return grant === "confirmed";
  return mode === ASSIST && (grant === "confirmed" || grant === "assist");
}

function foregroundRequired() {
  return { status: "error", stage: "blocked", deliveryStatus: "foreground_required", executionStatus: "not_started",
    error: "The exact operation needs foreground assistance. No message was submitted. An applicable foreground approval is required." };
}

module.exports = { STRICT, PREFERRED, ASSIST, EXECUTION_MODES, permitsForeground, foregroundRequired };

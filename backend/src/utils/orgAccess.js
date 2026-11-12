const mongoose = require("mongoose");
const Organization = require("../models/Organization");

const validId = (id) => mongoose.isValidObjectId(id);
const idOf = (v) => String(v && v._id ? v._id : v);

// "president" | "officer" | "member" | null (not part of the organization)
const roleOf = (org, userId) => {
  const uid = String(userId);
  const officer = org.officers.find((o) => o.user && idOf(o.user) === uid);
  if (officer) {
    return String(officer.title).toLowerCase() === "president"
      ? "president"
      : "officer";
  }
  if (org.members.some((m) => idOf(m) === uid)) return "member";
  return null;
};

// Loads an approved organization (full document) from req.params.id, or sends the error
const loadApprovedOrg = async (req, res) => {
  if (!validId(req.params.id)) {
    res.status(404).json({ message: "Organization not found" });
    return null;
  }
  const org = await Organization.findById(req.params.id);
  if (!org || org.status !== "approved") {
    res.status(404).json({ message: "Organization not found" });
    return null;
  }
  return org;
};

module.exports = { validId, idOf, roleOf, loadApprovedOrg };

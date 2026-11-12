const User = require("../models/User");
const Circle = require("../models/Circle");

const normalize = (list = []) =>
  list.map((i) => String(i).toLowerCase().trim()).filter(Boolean);

const getLimit = (req) => Math.min(parseInt(req.query.limit) || 10, 30);

// GET /api/discover/circles
// Circles you haven't joined, that still have room, ranked by shared interests
exports.discoverCircles = async (req, res, next) => {
  try {
    const myInterests = normalize(req.user.interests);

    const filter = {
      status: "approved",
      members: { $ne: req.user._id },
      $expr: { $lt: [{ $size: "$members" }, "$maxMembers"] },
    };
    // With no interests set, fall back to the newest open circles
    if (myInterests.length) filter.interests = { $in: myInterests };

    const circles = await Circle.find(filter)
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const results = circles
      .map((c) => {
        const shared = normalize(c.interests).filter((i) =>
          myInterests.includes(i),
        );
        return {
          id: c._id,
          name: c.name,
          description: c.description,
          interests: c.interests,
          memberCount: c.members.length,
          maxMembers: c.maxMembers,
          sharedInterests: shared,
          score: shared.length,
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, getLimit(req));

    res.json({ circles: results });
  } catch (err) {
    next(err);
  }
};

// GET /api/discover/people
// Other students ranked by shared interests (x2) plus same program (+1)
exports.discoverPeople = async (req, res, next) => {
  try {
    const myInterests = normalize(req.user.interests);
    const myProgram = (req.user.program || "").toLowerCase().trim();

    const candidates = await User.find({ _id: { $ne: req.user._id } })
      .select("name program yearLevel interests bio")
      .limit(300)
      .lean();

    const results = candidates
      .map((u) => {
        const shared = normalize(u.interests).filter((i) =>
          myInterests.includes(i),
        );
        const sameProgram =
          !!myProgram && (u.program || "").toLowerCase().trim() === myProgram;
        return {
          id: u._id,
          name: u.name,
          program: u.program,
          yearLevel: u.yearLevel,
          interests: u.interests,
          bio: u.bio,
          sharedInterests: shared,
          sameProgram,
          score: shared.length * 2 + (sameProgram ? 1 : 0),
        };
      })
      .filter((u) => u.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, getLimit(req));

    res.json({ people: results });
  } catch (err) {
    next(err);
  }
};

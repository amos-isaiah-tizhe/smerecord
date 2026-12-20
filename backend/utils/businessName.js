'use strict';
const User = require('../models/User');

const escapeRegex = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalise = s => String(s || '').replace(/\s+/g, ' ').trim();

const isTaken = async name =>
  !!(await User.findOne({ businessName: { $regex: new RegExp(`^${escapeRegex(name)}$`, 'i') } }).select('_id').lean());

// Ideas that stay close to the owner's own name, e.g. "Chika Store" -> "Chika Store Ventures"
const suggest = async (name, count = 4) => {
  const base = normalise(name);
  const candidates = [
    `${base} Ventures`, `${base} Enterprises`, `${base} Nigeria`, `${base} Global`,
    `${base} & Sons`, `${base} Ltd`, `${base} Stores`, `${base} NG`, `${base} 2`, `${base} Plus`,
  ].filter(c => c.length <= 100);
  const rows = await User.find({
    businessName: { $regex: new RegExp(`^(?:${candidates.map(escapeRegex).join('|')})$`, 'i') },
  }).select('businessName').lean();
  const taken = new Set(rows.map(r => r.businessName.toLowerCase()));
  return candidates.filter(c => !taken.has(c.toLowerCase())).slice(0, count);
};

module.exports = { escapeRegex, normalise, isTaken, suggest };

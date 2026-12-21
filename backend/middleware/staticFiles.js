'use strict';
const express = require('express');

// Pages, scripts and styles are checked with the server on every visit (an instant
// "304 not modified" when nothing changed). Without this, a browser could keep an old
// api.js for a day while loading a new admin.js, and the two would not match.
// Images and fonts can safely be kept for a day.
module.exports = (dir, production = process.env.NODE_ENV === 'production') =>
  express.static(dir, {
    extensions: ['html'],
    setHeaders: (res, filePath) => {
      const revalidate = !production || /\.(html|js|css|json)$/i.test(filePath);
      res.setHeader('Cache-Control', revalidate ? 'no-cache' : 'public, max-age=86400');
    },
  });

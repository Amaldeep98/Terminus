'use strict';
// The Claude Code skill Terminus installs (this Mac and servers): tells Claude how to show a picture to the user.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SKILL = `---
name: terminus-preview
description: Show an image to the user inside Terminus, their terminal app. Use whenever the user asks to preview, show, display or "let me see" an image, screenshot, chart, diagram, rendered page or generated picture, or when seeing the result would help them check your work. The picture appears in the Preview panel of this terminal.
---

# Show a picture in Terminus

The terminal cannot display images, so send them to the Preview panel of the user's Terminus window.

1. Get the picture into a file (PNG, JPEG, GIF or WebP, up to 10 MB).
   - A web page: use the \`terminus_browser_screenshot\` tool, or \`terminus-browser screenshot\`. Those are added to the Preview panel automatically.
   - An app or the screen on this machine: \`screencapture -x /tmp/shot.png\` (macOS), or a headless browser / test tool you already have.
   - A chart or diagram: write the image file from your code.
2. Send it: run \`terminus-browser preview /tmp/shot.png "what it shows"\`, or call the \`terminus_preview\` tool with the same path.
3. Tell the user it is ready: they open it with the picture button on this terminal's row in the Terminus list (it has a number when pictures are waiting). They can click a picture and press "Use in chat" to attach it to their next message.

This works the same on a server the user is logged in to over ssh. If the command says Terminus is not running, the connection to the user's Mac is down: say so instead of trying other ways.
`;
// changes whenever the tool or the skill changes, so servers that have an older copy can be told to update
const VERSION = crypto.createHash('sha1').update(SKILL).update(fs.readFileSync(path.join(__dirname, 'webcli.js'))).digest('hex').slice(0, 10);
module.exports = { SKILL, VERSION };

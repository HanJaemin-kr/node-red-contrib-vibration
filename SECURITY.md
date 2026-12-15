# Security Policy

## Supported versions

Only the latest released version receives security fixes.

## Reporting a vulnerability

Please do **not** open a public issue for security problems.

Report privately through GitHub: **Security** tab > **Report a vulnerability**
(https://github.com/HanJaemin-kr/node-red-contrib-vibration/security/advisories/new).

Include the affected version, a description of the problem and, if possible, steps or a flow that reproduces it.
You can expect an initial reply within about 7 days. Fixes are released as a patch version and credited in the
changelog unless you prefer otherwise.

## Scope

This package only does numerical processing of messages inside Node-RED (no network access, no file access,
no shell execution). The most relevant issues are crashes or unbounded resource use triggered by crafted
input messages (for example very large sample arrays) and vulnerable dependencies. The nodes limit inputs
to 1,048,576 samples by default (the library functions, when called directly, are not limited); the limit is configurable with `vibrationMaxSamples` in settings.js.

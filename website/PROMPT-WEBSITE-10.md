# New home page for pycmd.pages.dev (PyCmd 10)

Hi! I am the owner of PyCmd and of this website, which you look after. The other assistant, who
builds the apps, has made a new home page for PyCmd 10. It is one finished, tested file. Your part
is to put it live, **but only when I tell you that PyCmd 10.0.0 is released**. Until then, keep the
site exactly as it is: the page describes features that are not in the downloadable apps yet.

## The file

`website/home/index.html` in the public repository:

https://raw.githubusercontent.com/expstudiooficial/pycmd/claude/python-mobile-cmd-android-dj1ixb/website/home/index.html

It is one self-contained HTML file. All the CSS and JavaScript are inside it, and the only outside
thing it loads is Google Fonts (Bricolage Grotesque, Inter, JetBrains Mono, the same as now). It
reads the two update feeds the apps use, so the download buttons and version numbers are always
the newest real builds:

- Android: `https://raw.githubusercontent.com/expstudiooficial/pycmd/claude/python-mobile-cmd-android-dj1ixb/dist/latest.json`
- Windows: `https://raw.githubusercontent.com/expstudiooficial/pycmd/windowsmain/dist-windows/latest.json`

## What I want, when I say 10.0.0 is out

1. **Make this file the home page** (`/`), replacing the current one.
2. **Keep everything else**: the accounts API (`functions/api/v1/...`, `lib/pycmd-api.js`), the
   D1 binding, any other pages, and redirects. Change nothing in the API.
3. **Keep my contact address**: the footer of the new page links to GitHub issues for bug reports.
   If the current site has a contact or bug-report email, add the same `mailto:` link to the new
   footer next to "Report a bug".
4. Deploy, then check (below).

## What changed, so you know why

- **Light by default.** PyCmd 10 is light first. The page starts light, has a 🌙/☀️ toggle, and
  remembers the choice in the browser.
- **Local AI is gone.** The old page promoted "local AI on your own device". PyCmd 10 removed it.
  The agent now runs on the user's own AI key (14 providers; NVIDIA NIM, Gemini and Groq are free),
  and a guided setup gets a key in about a minute. Please make sure no other page still says
  "Local AI".
- **Animations.** The hero has a live demo: the agent makes a Kanban board card by card. Sections
  fade in as you scroll, the feature cards follow the pointer, providers orbit an orb, and a Paint
  skeleton waves. All motion stops for visitors who ask for reduced motion, and the demo pauses
  when it is off screen.

## Checks after deploying

- `https://pycmd.pages.dev/` shows "One console. Your own AI. Phone and PC." in light mode.
- The download cards show real version numbers (not "Latest version") within a second or two.
- "Download the APK" and "Download the installer" start downloads.
- The 🌙 button switches to dark mode, and dark mode is still on after a reload.
- On a phone, nothing scrolls sideways.
- The accounts API still answers: `https://pycmd.pages.dev/api/v1/health` gives `ok: true`.

The page was tested in Chromium at desktop and phone sizes, light and dark, with no errors:
`tools/test_website_home.js` in the repository.

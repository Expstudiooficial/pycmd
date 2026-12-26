package com.expstudio.pycmd.util

import android.content.Context
import androidx.core.content.edit
import com.expstudio.pycmd.BuildConfig

/**
 * One release's worth of changes.
 *
 * Three lists rather than one, because "what did you add" and "what did you
 * take away" are different questions and people scan for different ones.
 *
 * Not called `Release`: [com.expstudio.pycmd.util.Updater] already has one of
 * those, and it means a build available to download rather than a list of what
 * changed in it.
 */
data class ReleaseNote(
    val versionCode: Int,
    val versionName: String,
    val headline: String,
    val added: List<String> = emptyList(),
    val fixed: List<String> = emptyList(),
    val removed: List<String> = emptyList(),
) {
    val total: Int get() = added.size + fixed.size + removed.size
}

/**
 * What changed, shipped inside the build it describes.
 *
 * In the APK rather than fetched, for two reasons. It works on a phone with no
 * signal, which is where this app gets used; and it cannot disagree with the
 * build it is describing, which a changelog downloaded from a branch can and
 * eventually does.
 *
 * Newest first. `dist/README.md` carries the same text for people reading on
 * GitHub, and `tools/test_release_notes.py` checks the top entry here matches
 * the version actually being built.
 */
object ReleaseNotes {

    val ALL: List<ReleaseNote> = listOf(
        ReleaseNote(
            versionCode = 62,
            versionName = "11.2.1",
            headline = "The Terminal opens on Android.",
            added = emptyList(),
            fixed = listOf("Terminal: the Android shell and Linux did not open (\"module 'os' has no attribute 'openpty'\")."),
        ),
        ReleaseNote(
            versionCode = 61,
            versionName = "11.2.0",
            headline = "PyCmd helps you write code that works, and no longer loses what you made.",
            added = listOf(
                "Word suggestions while you type code: tap a word instead of typing it.",
                "Check my code finds mistakes before you run it, Explain this error says what went wrong, and Test my program shows whether the right thing comes out. All without internet.",
                "Step Through: watch your program run line by line.",
                "Editor tabs: several files open at once. Text you did not save comes back after the app was closed.",
                "Time Machine: earlier versions of your files, also deleted ones.",
                "Find Everything searches files, notes, documents and chats. Data opens tables and databases on your phone.",
                "Recently deleted in Office and Journal, and a notepad in the calculator.",
            ),
            fixed = listOf(
                "Important: the AI agent can no longer read your saved API keys or other hidden files, and documents from other people can no longer run code.",
                "Save as, Studio, Paint and the console no longer replace or delete the wrong thing without asking.",
                "The cursor and the line numbers stay next to their line on every screen.",
                "Cloud files take less room and come back exactly as they were.",
            ),
        ),
        ReleaseNote(
            versionCode = 60,
            versionName = "11.1.1",
            headline = "The voice pet hears you through Bluetooth headphones, and Atlarilic OS phones run code with their own engine.",
            added = listOf(
                "Atlarilic OS: files you run and new terminals use Forge, the phone's own compilers and terminal. More › Run code with switches back to PyCmd. Other phones do not change.",
            ),
            fixed = listOf(
                "Voice pet: it listens through your headset's microphone, and tries the next one when it hears nothing. Say yes to the Bluetooth (nearby devices) question.",
                "On Android 15, PyCmd no longer closes when a server or program has been running in the background for six hours.",
            ),
        ),
        ReleaseNote(
            versionCode = 59,
            versionName = "11.1.0",
            headline = "Meet your voice pet: talk to PyCmd, it talks back, sees the app and changes things live.",
            added = listOf(
                "Voice pet: in the AI agent pick a voice model (🎙 Gemini Live or OpenAI Realtime). A little pet appears and floats over every tab - talk to it, interrupt it, ask it to look at the screen (only PyCmd's) and to do things: notes, Creator, Office, files, the terminal. Tap it to mute, hold it to end. Pick a normal model to send it away.",
                "AI agent: attach up to 3 files or pictures to a message (100 KB together) - or paste a screenshot.",
                "Cloud storage is now 2.5 MB per account (500 KB a file).",
            ),
            fixed = listOf(
                "Terminal no longer opens a shell by itself, and switching sides no longer garbles it.",
            ),
        ),
        ReleaseNote(
            versionCode = 58,
            versionName = "11.0.2",
            headline = "The Terminal is now inside the Console, and an installed Linux shows as installed.",
            added = listOf("Console tab: Python console | Terminal switches at the top."),
            fixed = listOf(
                "Closed terminal tabs no longer reopen by themselves.",
                "After installing Linux the Terminal kept offering the download. It now shows Open, or the exact reason Linux did not start.",
            ),
        ),
        ReleaseNote(
            versionCode = 57,
            versionName = "11.0.1",
            headline = "A real Linux terminal on your phone, and Creator games exported as Android and Windows apps.",
            added = listOf(
                "Terminal (More › Terminal): Alpine Linux (4 MB) or Ubuntu (30 MB), downloaded once, then offline. apk add / apt install anything - Python, Node.js, git, compilers. No root needed. Tabs, a key row with Ctrl, Esc, Tab and arrows, copy and paste. Your PyCmd files are in ~/PyCmd.",
                "Creator › Advanced › File › Export as an Android app (.apk): your game becomes its own app with its own icon - Install now puts it on this phone. Export as a Windows app (.exe) makes a program for any Windows 10 or 11 PC.",
                "The AI agent can run Linux commands in the Terminal and export games as apps.",
            ),
            fixed = listOf(
                "Creator: File › Game settings did nothing you could see. It now opens the game's settings and lights them up.",
                "Paint: dragging a box to select several objects crashed. It selects them now.",
                "Copy buttons (Calculator, AI agent) said Copied even when the phone refused - now they copy another way or say so.",
                "Optimize: Add with an empty box now says what to type.",
            ),
        ),
        ReleaseNote(
            versionCode = 56,
            versionName = "11.0.0",
            headline = "PyCmd 11: a much stronger spreadsheet, and an AI agent that knows how to use Notes, Creator, Office and Paint.",
            added = listOf(
                "Cells works like a real spreadsheet: several sheets in one workbook (tabs at the bottom, Sheet2!A1 references), and .xlsx files open and save every sheet.",
                "Cells has ribbon tabs (Home, Insert, Formulas, Data, View), a name box, a fill handle that continues series (1 2 3, dates, Mon Tue, Q1 Q2, Item 1 Item 2), merge cells, borders, cell notes and dropdown lists.",
                "Insert and delete rows and columns: formulas follow, and a deleted cell shows #REF! like Excel.",
                "Cells templates: monthly budget, invoice, grade book, habit tracker, loan calculator, weekly schedule. Right-click (or long-press) a cell for its menu.",
                "About 30 more formulas, including EOMONTH, DATEDIF, NETWORKDAYS, WORKDAY, TEXTBEFORE, PERCENTILE, QUARTILE, CORREL, FORECAST, IRR and NPER.",
                "The AI agent reads built-in how-to guides before it builds: the right Creator blocks for clickers, platformers and dodge games, plus Notes, Office, Paint and Files.",
            ),
            fixed = listOf(
                "Creator: pressing a button while a game was still opening caused an error. It waits now.",
                "Office CV Studio: export works again.",
            ),
        ),
        ReleaseNote(
            versionCode = 55,
            versionName = "10.1.0",
            headline = "The AI agent works with Google Gemini after a web search or any other step.",
            fixed = listOf(
                "With Google Gemini, the agent stopped after its first step (a web search, a file list...) with \"AttributeError: 'list' object has no attribute 'get'\". Gemini's error replies are read properly now, and when a provider refuses the earlier steps the agent asks again with them written out - it carries on.",
            ),
        ),
        ReleaseNote(
            versionCode = 54,
            versionName = "10.0.0",
            headline = "PyCmd 10: your own AI key, a light new look, and an AI that works inside Notes, Creator and Paint.",
            added = listOf(
                "Version 10 for everyone: the phone and the PC now share version numbers.",
                "The AI agent runs on an AI service you pick, with your own key - no PyCmd limits. 14 providers, NVIDIA NIM first, and the model list comes straight from the provider.",
                "A guided setup gets you a free AI key in about a minute (NVIDIA NIM, Google Gemini or Groq): open the key page, paste, done.",
                "Light by default: the new Paper look. Your chosen theme stays if you picked one.",
                "The AI works on your Notes live while they are open: it reads every card and what you selected, and can move, edit, tick, arrange, select and delete cards. One Undo takes a change back.",
                "The AI edits Creator games block by block and exports a game as one web page that plays anywhere.",
                "Paint's Simple mode: every bone has three handles - stretch from the end, bend from the middle, grow a new bone from any joint - and bends and stretches animate. Onion skin, motion styles, sprite sheets and video export.",
                "New guides: Creator, Notes and the AI agent.",
                "Smoother everywhere: screens glide in, tabs pop, cards and buttons press under your finger, chat messages slide in, and switches slide with a haptic tick. Reduced motion (Appearance) turns it all off.",
            ),
            fixed = listOf(
                "Links in tool pages (like 'Get a key') now open in the browser - before, they did nothing.",
                "Status bar icons follow the theme, so they are readable on light and dark themes.",
            ),
            removed = listOf(
                "Local AI (models on the phone): the agent uses your own provider key instead, and the app is smaller.",
                "The daily AI limits.",
            ),
        ),
        ReleaseNote(
            versionCode = 53,
            versionName = "5.2.0",
            headline = "The AI builds inside your apps, smart guides and full-screen slide shows in Office, and better Creator games.",
            added = listOf(
                "The AI agent builds inside PyCmd: Creator games with real objects, events and blocks, Office documents (docs, sheets, slides, flowcharts, outlines, plans), Notes cards and arrows, and Paint designs. The same tools work from an AI on your PC through MCP.",
                "Office slides and diagrams have smart guides: items snap to the slide and to each other, with equal spacing and matching sizes, X/Y/W/H fields, align buttons and keyboard nudging.",
                "Office: Quill is a full word processor (styles, fonts, page setup, tables and pictures tools, versions, open and save Word .docx), Cells is a real spreadsheet (110+ functions like VLOOKUP and SUMIF, styles, undo, fill, conditional colours, filter, Excel .xlsx), and PDF Press makes real PDF files from pictures, camera scans and slides.",
                "Slide shows go truly full screen, with transitions, a progress bar, swipe, blank screen (B/W) and jump-to-slide. ⛶ gives every Office tool the whole screen.",
                "Creator: the Clicker template is a real idle game (upgrades, income every second), Space dodge has a title screen, lives, levels, bonus stars and a saved best score, and the Platformer can be won - a goal with a time bonus, enemies you stomp, and a saved best score.",
                "Creator's full guide opens inside Studio (? › Full guide), with how to show a variable on screen and make a clicker.",
            ),
            fixed = listOf(
                "Creator: running a game could fail with \"PyStudio is not defined\", and 3D games could fail to start, when the player frame could not load its scripts. It now plays in the page instead.",
                "The cloud AI no longer gives up after 20 seconds on a big task.",
                "Tapping fast in a clicker no longer loses taps.",
            ),
        ),
        ReleaseNote(
            versionCode = 52,
            versionName = "5.1.0",
            headline = "An Office suite, a Design studio, and safer, smarter Local AI and Optimize.",
            added = listOf(
                "Office (More): 15 tools - a writer, spreadsheet with formulas and charts, slides, a video editor, PDF export, outline, planner, diagrams, forms, contacts, Markdown, a records table, a utility workbench, a snippet vault and a CV builder. Saved on your device; a warning when something is too big for the cloud.",
                "Paint is now a Design studio: layers, movable text and shapes, templates, filters, SVG/PNG/JPG export - plus a Simple mode that draws from a skeleton of bones you pose, with easy keyframe animation and GIF export.",
            ),
            fixed = listOf(
                "Local AI would not load the lightest model: the RAM limit was a hard wall that blocked it. The limit is gone; the slider only guides model choice now.",
                "Optimize no longer suggests important things: it never offers PyCmd, Documents, photos, or files in a project - only clearly-named copies and throwaway downloads.",
                "Local AI explains failures in plain words with a Try again button.",
            ),
        ),
        ReleaseNote(
            versionCode = 51,
            versionName = "5.0.2",
            headline = "Local AI: clearer errors and a Try again button.",
            fixed = listOf("When a local model fails to start, Local AI says why in plain words and offers Try again."),
        ),
        ReleaseNote(
            versionCode = 50,
            versionName = "5.0.1",
            headline = "Fixes for Local AI, Optimize and saving.",
            fixed = listOf(
                "Buttons and bars that should be hidden showed anyway on some pages (Local AI, Optimize).",
                "Optimize no longer reads files that live only online (OneDrive), and very big files are checked faster.",
                "Two pages saving at the same moment could lose one save.",
                "The chats' cloud copy no longer freezes the agent page while it uploads.",
                "The agent waits for a local model that is still downloading instead of giving up after 10 minutes.",
            ),
        ),
        ReleaseNote(
            versionCode = 49,
            versionName = "5.0.0",
            headline = "Local AI on your phone, an Optimize tab, a much better Notes board and Creator with about 500 blocks.",
            added = listOf(
                "Local AI (More): open models run on the phone - private, free, no daily limits. A library with search, a best-model pick from your RAM and storage, download, run and stop, and settings.",
                "The AI agent can switch between the cloud and your local model at any time, even in the middle of a chat.",
                "Optimize (More): finds exact copies, caches, build junk, unfinished downloads and big forgotten files, says why, and frees the space you tick.",
                "Chats: rename, pin and duplicate; they are kept by the app and survive restarts, and the cloud copy is always the newest one.",
                "Notes board: Markdown, tick lists, tags and filters, due dates, kanban columns, templates, search across boards, a mini map, curved arrows and much smoother on phones.",
                "Creator Advanced mode: about 500 blocks with a search bar, and a Run JavaScript block with a guide.",
            ),
            fixed = listOf(
                "The agent's file tools now always use your workspace.",
                "Security: only the agent page can run tools, hidden files are never served by Servers, the agent cannot open addresses on your own network, and the cloud only talks https.",
            ),
        ),
        ReleaseNote(
            versionCode = 48,
            versionName = "4.7.0",
            headline = "The AI agent can search the web, compact long chats and keep them in your cloud.",
            added = listOf(
                "Web search: the agent searches (DuckDuckGo, Bing, Wikipedia), reads pages and answers from them with the link.",
                "✂ Compact: the agent rewrites the old part of a chat as a short summary, so long chats cost far fewer tokens. It also does it by itself when a chat gets long.",
                "Your chats are saved, compressed, in your PyCmd cloud and come back on your other devices.",
                "Up to 10 chats; long tool output is shortened when it is stored, so chats stay small.",
            ),
            fixed = listOf(
                "Asked to save to a file like notes/x.md, it saves a file instead of a board note.",
                "The agent knows today's date and trusts what it reads over its old memory.",
            ),
        ),
        ReleaseNote(
            versionCode = 47,
            versionName = "4.6.0",
            headline = "The AI agent now really does things: it saves files, runs code and finishes by itself.",
            fixed = listOf(
                "The agent used to paste code for you to copy. It now uses real tool calls: it saves files in your workspace, runs scripts and reports what happened.",
                "It no longer repeats the same step; it stops and sums up when the job is done.",
                "Asked for a script, it saves it as a file and then runs it.",
            ),
        ),
        ReleaseNote(
            versionCode = 46,
            versionName = "4.5.0",
            headline = "The AI agent can do much bigger jobs, and keeps going by itself.",
            added = listOf(
                "One AI request can now use up to 40,000 tokens (was 700 for its answer), and it sees far more of your files and results.",
                "The agent knows how much of today's budget is left and wraps up neatly before it runs out. You get a warning too.",
                "If the daily limit stops a task, it carries on by itself once the limits reset - while PyCmd is open on that chat.",
                "Routines: tasks that run every day at a time, or every so many minutes, while the agent tab is open.",
                "Up to 100 steps per message, then it keeps going by itself (you choose how often); a token budget per task.",
                "Type the next thing while it works - messages queue up. It retries by itself when the AI does not answer, and plays a sound when a long task is done.",
                "Old tool results are shortened by themselves, so long chats use fewer tokens.",
            ),
        ),
        ReleaseNote(
            versionCode = 45,
            versionName = "4.4.0",
            headline = "An AI agent that can run your whole PyCmd for you.",
            added = listOf(
                "AI agent (More): sign in, then ask in plain words. It can find, download, play and stop music, " +
                    "make, edit and delete files, change the theme, use the console, plugins and Creator.",
                "You see every step as a pill you can open. Ask mode asks before anything that changes things; " +
                    "Auto runs on its own; Read only never changes anything.",
                "Custom instructions, saved chats with search, export as Markdown, quick prompts, a usage meter " +
                    "and a tool browser.",
                "Each account gets 85,000 AI tokens and 50 requests a day.",
            ),
            fixed = listOf(
                "At most 2 accounts can be made from one network address.",
            ),
        ),
        ReleaseNote(
            versionCode = 44,
            versionName = "4.3.0",
            headline = "Four new tabs: Calculator, Timers, Paint and Journal - and a big bug sweep.",
            added = listOf(
                "Calculator (More): scientific keys, typed maths with history and memory, degrees or radians, " +
                    "a unit converter for 8 kinds of units, number bases, tip and split, percent and days between dates.",
                "Timers: a stopwatch with laps (save them as a file), as many named timers at once as you like, " +
                    "focus sessions (pomodoro) with long breaks, and a world clock.",
                "Paint: pen, marker, eraser, spray, lines, arrows, boxes, circles, fill, text and a colour picker, " +
                    "undo and redo, canvas sizes, open a picture, and save as PNG into Files > tools.",
                "Journal: a diary with moods, #tags, search, a day streak, Markdown preview and export.",
            ),
            fixed = listOf(
                "Console: tail, rm -r, mkdir -p, ls -l, du, cp into itself, wc and diff of big files, grep with broken links, hash of a folder, and pcmd remove are fixed; help lists every command.",
                "Music: free downloads check the library has room and report a refused song; searches with symbols work.",
                "Cloud: a dropped connection is a clear message, the sign-in file is private from the start, and a damaged progress import is refused.",
            ),
        ),
        ReleaseNote(
            versionCode = 43,
            versionName = "4.2.0",
            headline = "Free full songs in Music, Pages inside Servers, and more Creator blocks.",
            added = listOf(
                "Music > Free music: search thousands of free songs (Creative Commons and public domain, " +
                    "from the Internet Archive) and download whole songs - not 30-second clips.",
                "Pages now lives inside the Servers tab (Servers | Pages at the top).",
                "Creator: 17 new Advanced blocks (melodies, orbit, random place, vibrate, wait a random time, " +
                    "keep a number in range, stop everything, restart the game...) and 15 new Basic Python blocks.",
            ),
            fixed = listOf(
                "Creator: the full-screen button in Play works in the app.",
                "Cloud storage is now 450 KB per account, and one file can be at most 100 KB.",
            ),
        ),
        ReleaseNote(
            versionCode = 42,
            versionName = "4.1.1",
            headline = "Creator: Play works on phones, and the Animator shows the scene.",
            added = listOf(),
            fixed = listOf(
                "Creator Studio: Play did nothing on Android - the game now runs.",
                "The Animate tab on a phone now shows the scene above the timeline, so objects can be picked and moved.",
            ),
        ),
        ReleaseNote(
            versionCode = 41,
            versionName = "4.1.0",
            headline = "Creator is built in, with a new Advanced mode: make 2D and 3D games and animate them.",
            added = listOf(
                "Creator is part of PyCmd now (More > Creator), like Notes - the plugin is gone and " +
                    "your block projects moved over by themselves.",
                "Two modes. Basic is the blocks you know: real code in eleven languages. Advanced " +
                    "(Studio) makes games: scenes, objects, pictures and sounds, in 2D or in 3D.",
                "Events: Scratch-style blocks for every object - when a key is pressed, when it " +
                    "touches something, every second, when it is tapped - with 90 action blocks and " +
                    "ready-made behaviours (platformer player, coins, enemies, shooting, spawners).",
                "The Animator: animate many objects at once on one timeline. Key them all with one " +
                    "tap, or turn on Record and just move things. Easing, loops, onion skin, " +
                    "copy and paste keys, and frame-by-frame pictures.",
                "Behaviours without code: solid walls, gravity and bounce, run-and-jump players, " +
                    "top-down movement, bullets, dragging, wrap-around and touch buttons on phones.",
                "3D: boxes, spheres, rings, lights and more, with shadows, fog, a sky, and a " +
                    "third-person, first-person or top-down camera.",
                "Nine templates to start from, a pixel painter for your own sprites, layers, " +
                    "folders, smart guides, undo, and Play right in the app.",
                "Games save on the phone (Files > creator) by default. You can save to your " +
                    "cloud too - Creator warns first, because cloud storage holds only 800 KB.",
                "Export a game as one web page that runs in any browser.",
            ),
            fixed = listOf(),
        ),
        ReleaseNote(
            versionCode = 40,
            versionName = "4.0.0",
            headline = "PyCmd 2: the language gets its own fast engine, packages and more.",
            added = listOf(
                "A new engine for PyCmd, written in Kotlin and built into the app: no Python in " +
                    "between. Loops and function calls run about twice as fast as before.",
                "Traits: a struct can promise methods (struct Dog impl Speaker), with default " +
                    "methods and checks that the promise is kept.",
                "Enums that hold data - Shape.Circle(r: float) - and match takes the data out.",
                "Operators for your own types: plus, minus, times, compare, show, len and [] " +
                    "make + - * < print len() and x[i] work on your structs.",
                "8 more libraries: collections, date, csv, hash, base64, uuid, path and matrix - " +
                    "19 in all - and many new list, map and number methods.",
                "Packages: pcmd packages lists 34 of them (graphs, trees, fractions, ciphers, " +
                    "tables, dice, cards...), pcmd add graph installs one, use graph uses it.",
                ".pycmd files run as well as .pcmd.",
                "Learn > PyCmd: 47 new lesson topics for all of the above, and Creator has blocks " +
                    "for traits, enums with data and operators.",
                "Files has a Cloud folder: open, download and delete what you saved to the cloud, " +
                    "upload, or download it all at once.",
                "The Cloud plugin has a Download button on every stored file.",
                "Docs > Fork: the source download is always the newest code and is called " +
                    "pycmdcode.zip.",
            ),
            fixed = listOf(
                "Notes board: to-do items can be deleted (the x, or Backspace on an empty item), " +
                    "and the card menu can remove all ticked items.",
                "Notes board: the resize and link handles were hard to hit and showed on every " +
                    "card - now they are bigger, sized to the zoom, and only on the selected card.",
            ),
        ),
        ReleaseNote(
            versionCode = 39,
            versionName = "3.9.0",
            headline = "PyCmd, the language: our own, built into the app, with 1,804 lessons.",
            added = listOf(
                "A new language, made for this app: PyCmd (.pcmd). Easy to read like Python, " +
                    "with let and var, checked types, structs, enums, match, lambdas, " +
                    "pipelines (|>), try/catch and test blocks.",
                "Checked before it runs: a typo, a let that changes or a wrong type is " +
                    "caught with the line and a \"did you mean\", before any of it runs.",
                "Safe: programs cannot reach Python or the rest of the phone, files stay " +
                    "in the program's own folder, and whole numbers never overflow.",
                "Fast for what it is: it is compiled to Python bytecode, so it runs as fast " +
                    "as Python, not as a slow step-by-step interpreter. It is not as fast " +
                    "as C++ or Rust, and nothing that runs on a phone's Python can be.",
                "11 libraries: math, random, time, json, fs, regex, stats, text, http, " +
                    "color and sys. Your own .pcmd files work as libraries too.",
                "Learn > PyCmd: 1,804 lessons, from hello to structs, match and projects. " +
                    "It is first in the list.",
                "Creator: build PyCmd out of 66 blocks and run it in the tab.",
                "Console: pcmd new, pcmd test, pcmd check, pcmd py (see the Python it " +
                    "becomes) and pcmd -e for one line. Run a .pcmd file like any other.",
            ),
            fixed = listOf(),
        ),
        ReleaseNote(
            versionCode = 38,
            versionName = "3.8.0",
            headline = "Notes on every device: your boards sync between your phone and your PC.",
            added = listOf(
                "Sign in to your PyCmd account and Notes syncs through its cloud storage. A board " +
                    "you make on the phone is on the PC, and the other way round.",
                "It syncs by itself a few seconds after you stop, and when Notes opens. " +
                    "Sync does it now. Where both changed, the newer board wins, and a " +
                    "deleted board stays deleted everywhere.",
            ),
            fixed = listOf(
                "A board dropped into one workspace no longer shows up in another workspace " +
                    "that has never been saved.",
            ),
        ),
        ReleaseNote(
            versionCode = 37,
            versionName = "3.7.0",
            headline = "Notes is built in, you can write in it, and the board does a lot more.",
            added = listOf(
                "Notes (More > Notes) is part of PyCmd now, full screen, instead of the Board " +
                    "plugin. Your boards moved over by themselves.",
                "Long-press a card, an arrow or the board for what you can do with it. Use " +
                    "Select to pick several cards and move, colour or delete them together.",
                "Sections hold cards and move them with them. There are code cards, and " +
                    "notes understand **bold**, *italic*, `code` and - lists.",
                "Arrows can be one-way, two-way or plain lines, dashed, and any colour. Cards " +
                    "can be locked, brought to the front or sent to the back.",
                "Find, snap to grid, and templates: Kanban, mind map, my week, project, and " +
                    "pros and cons.",
                "Add pictures from your gallery, and Export a board as a picture (.png) or as " +
                    "Markdown.",
                "AI agents over MCP can read your boards and add notes to them.",
            ),
            fixed = listOf(
                "Text in a card can be edited: tap it twice, as often as you like. In 3.6 the " +
                    "board took the taps before they reached the text.",
            ),
        ),
        ReleaseNote(
            versionCode = 36,
            versionName = "3.6.0",
            headline = "Board: notes, images and to-dos you arrange and connect. And ten new console tools.",
            added = listOf(
                "Board, a new plugin that starts switched on: drop notes, headings, to-do lists, " +
                    "images and links anywhere, drag them around, colour them and connect them " +
                    "with arrows. Pinch to zoom, drag the background to move, tap a card twice " +
                    "to write in it.",
                "Several boards, undo, and Export .md, which writes a board to your workspace " +
                    "as Markdown. `note <text>` in the console drops a note on your board.",
                "Ten console tools, the same as on the PC: calc, todo, passgen, hash, base64, " +
                    "wc, grep, diff, cal and loc. `help` lists them all.",
            ),
        ),
        ReleaseNote(
            versionCode = 35,
            versionName = "3.5.0",
            headline = "Creator 3.0: build code from blocks, run it right there, and turn code back into blocks.",
            added = listOf(
                "Creator was rebuilt. Python, C, Go, Rust and JavaScript run inside the " +
                    "Creator tab, with an Input box for input(). HTML, CSS and Markdown get " +
                    "a live preview, and JSON is checked.",
                "Import code: paste code, or pick a file, and it comes back as blocks with " +
                    "their values filled in. Every line is checked to write exactly what " +
                    "it read, and anything no block writes is kept as a line of code.",
                "When a program fails, its line turns red and the block that wrote it is " +
                    "selected. A loop that never ends is stopped after 10 seconds, which " +
                    "can be changed in Creator's settings.",
                "Undo and redo, search, move and indent buttons, and projects that save " +
                    "themselves. Each language keeps its own script. On a phone, the " +
                    "panes are tabs along the bottom.",
                "Python is now 3.13.16, the newest 3.13 release, on Chaquopy 17.2. It is " +
                    "the real CPython with its whole standard library, built for Android.",
            ),
            fixed = listOf(
                "Updating a built-in plugin no longer throws away what it saved, such as " +
                    "Creator's projects or Scheduler's jobs.",
                "A built-in plugin is refreshed whenever its files change, not only when " +
                    "its version number does. Creator had kept its old look for that reason.",
            ),
        ),
        ReleaseNote(
            versionCode = 30,
            versionName = "3.0.0",
            headline = "AI agents can drive PyCmd, and every account gets 800 KB of cloud storage.",
            added = listOf(
                "MCP (More > MCP): switch it on and an AI app on your computer - Claude Code, " +
                    "Antigravity, Cursor, VS Code, Gemini, Codex - can use PyCmd on this " +
                    "phone: the workspace's files, Python, PyCmdTeach, cloud storage, and the " +
                    "screen itself (tabs, console, editor, screenshots). Set-up for each app " +
                    "is one Copy away.",
                "MCP is safe by default: off until switched on, on this phone only unless " +
                    "Allow Wi-Fi is on, a token on every request, and a read-only mode.",
                "800 KB of cloud storage for every PyCmd account: Cloud files on the account " +
                    "card uploads, saves into workspace/cloud, and deletes.",
            ),
            fixed = listOf(
                "Learn progress takes about a tenth of the space online: the website stores " +
                    "it compressed. Nothing changes in the app.",
            ),
        ),
        ReleaseNote(
            versionCode = 29,
            versionName = "2.9.0",
            headline = "About 1,800 lessons in every course, and a PyCmd account.",
            added = listOf(
                "Every PyCmdTeach course has about 1,800 lessons - 50,466 in 28 " +
                    "languages, up from 8,874. The small courses grew from about 100. " +
                    "The new ones are practice rounds: every kind of exercise again, " +
                    "with new code each round, run on the real compilers before release.",
                "For JSON, YAML, TOML, XML, CSV, INI, regex, .gitignore, Makefile, " +
                    "Dockerfile, HTML, CSS and Markdown, practice asks about a real " +
                    "document: which value a key holds, how many rows, whether it loads.",
                "A PyCmd account: sign up with a username and password and your " +
                    "progress follows you between this phone and PyCmd for Windows. " +
                    "A taken username is caught while you type.",
                "Your password never leaves the phone: PyCmd sends pycmd.pages.dev " +
                    "a key made from it, and the website stretches that again before " +
                    "keeping it. The app holds no database key.",
                "Export your progress to a .json file, and import one - added to " +
                    "what you have, or replacing it. It works with the Windows app too.",
                "Courses open with their units folded, the one with your next lesson " +
                    "open, and practice in its own section with a Practise button.",
            ),
            fixed = listOf(
                "The course list put the biggest course first, which with every " +
                    "course the same size meant no order at all. Your courses come " +
                    "first now, then the most popular languages.",
                "Wrong answers on offer are the same kind of thing as the right one " +
                    "- a number for \"how many\" - so they no longer give it away.",
                "The Teach tab opens faster: lessons are counted without being built.",
            ),
        ),
        ReleaseNote(
            versionCode = 28,
            versionName = "2.8.1",
            headline = "Every \"Spot the mistake\" lesson is a real question now.",
            fixed = listOf(
                "\"Spot the mistake\" on a one-line program showed a single line " +
                    "to tap, so it could not be got wrong and taught nothing. Those " +
                    "164 lessons are gone; every one left has at least two lines " +
                    "to choose from. PyCmdTeach has 8,874 lessons.",
                "If you missed one of those lessons, Review no longer counts it, " +
                    "so the number on the button matches what it opens.",
                "If the last lesson you opened was one of them, Continue takes you " +
                    "to the next lesson in the same topic instead of disappearing.",
            ),
        ),
        ReleaseNote(
            versionCode = 27,
            versionName = "2.8.0",
            headline = "PyCmdTeach more than doubled, and Show me shows you.",
            added = listOf(
                "PyCmdTeach has 9,038 lessons now, up from 3,781. Every one of the " +
                    "28 courses gained new units - Python alone went from 625 " +
                    "lessons to over 1,500.",
                "Two new kinds of lesson: \"Which one prints it?\" puts four " +
                    "snippets side by side and asks which gives the output, and " +
                    "\"Spot the mistake\" breaks one line of a program and asks " +
                    "you to find it.",
                "Review: every answer you get wrong is kept, and the Review " +
                    "button takes you back through them until you get them right.",
                "Continue: the Teach tab opens on the lesson you were last in.",
                "A daily goal, with - and + to set it, and a bar that fills as " +
                    "you go.",
                "Search every lesson in every course from the top of the tab.",
                "Write-it-yourself lessons in the languages a phone cannot run " +
                    "now tell you how the answer starts.",
            ),
            fixed = listOf(
                "Show me showed nothing. A write-it-yourself lesson never carried " +
                    "its own answer, so the button opened an empty box. It shows " +
                    "the answer now.",
                "The Editor button opened the wrong code: a fill-the-gap lesson " +
                    "opened its code with the gap still in it, an ordering lesson " +
                    "opened its lines shuffled, and a write lesson opened an " +
                    "empty file. All of them open the real snippet now.",
                "Answers compared rather than run no longer fail over spacing or " +
                    "over ' versus \".",
                "The C interpreter: static locals kept resetting, sizeof on an " +
                    "array gave the size of a pointer, sizeof *p dereferenced p, " +
                    "function pointers could not be declared, unions did not " +
                    "share their memory, and qsort and bsearch were missing. All " +
                    "fixed - every one of them was found by a lesson.",
                "The Rust interpreter: BTreeMap and BTreeSet walked their keys " +
                    "in insertion order rather than sorted, and self.0 on a tuple " +
                    "struct read as the number 0.0.",
                "The Go interpreter: reading a missing key from a map of slices " +
                    "gave 0 instead of an empty slice, so append refused it.",
                "Two lessons in 2.7.0 stated the wrong output - Lua's ipairs and " +
                    "a shell pipe. Every lesson is now checked against the real " +
                    "node, ruby, php, lua, java, g++, gcc, go, rustc, bash and " +
                    "sqlite3 before release.",
            ),
        ),
        ReleaseNote(
            versionCode = 26,
            versionName = "2.7.0",
            headline = "PyCmdTeach, themes, and PyCmd on an emulator.",
            added = listOf(
                "PyCmdTeach: a new tab with 28 courses and over 3,700 lessons, " +
                    "covering every language the app can run, edit or highlight - " +
                    "and regular expressions. Free, offline, no account.",
                "Lessons are interactive five ways: read it, predict what it " +
                    "prints, fill the gap, put the lines in order, write it " +
                    "yourself. For Python, C, Rust and Go the last one is marked " +
                    "by actually running what you wrote.",
                "Appearance: six themes, including Halloween 2026 - pumpkin and " +
                    "purple - plus Terminal Green, Amber CRT, Paper and Slate. " +
                    "Classic Green is still the default and still the one it " +
                    "goes back to.",
                "Your own themes: copy any of the six and edit all twenty of its " +
                    "colours. Corner roundness, code text size and an " +
                    "animations-off switch too.",
                "Themes reach everything. The console, the editor and every " +
                    "plugin panel take the same palette as the chrome around them.",
                "A what's new screen after an update. This one. It is dismissed " +
                    "with Read and does not come back until the next version.",
                "The version archive goes up to 10 GB, from 2, with 100 MB added " +
                    "at the bottom - and it now says how much room the phone " +
                    "actually has.",
                "System has a Device card: the processor, whether this is an " +
                    "emulator, and whether the Python in this build matches. " +
                    "Copy it into a bug report in one tap.",
            ),
            fixed = listOf(
                "PyCmd runs on an emulator. The published APK is now the " +
                    "universal one, so an x86_64 emulator - which is what an " +
                    "emulator on a PC is - can install it and start Python. The " +
                    "arm64-only build it used to publish could not, which is why " +
                    "it crashed or hung on every emulator anybody tried.",
                "Plugin panels look like part of the app. The blue palette they " +
                    "had of their own is gone, along with their own button shape " +
                    "and their own spacing; cards, buttons, fields, sliders, " +
                    "check boxes, tabs and tables are the app's now.",
                "Sliders, check boxes and radio buttons in panels are drawn by " +
                    "the app instead of by Android, so they are the accent colour " +
                    "rather than system blue.",
                "A panel opened while the app was being themed no longer paints " +
                    "once in the old colours first.",
                "Python's `input()` lesson no longer assumes there is something " +
                    "on standard input.",
            ),
            removed = listOf(
                "The blue plugin stylesheet, which was the only part of the app " +
                    "that was not the app's colours.",
                "The hard-coded 14 dp corner on cards and buttons - it is a " +
                    "setting now.",
            ),
        ),
        ReleaseNote(
            versionCode = 25,
            versionName = "2.6.1",
            headline = "Sliders in plugin panels work again.",
            fixed = listOf(
                "Dragging a slider in any plugin panel handed the gesture to the " +
                    "app's scrolling list a few pixels in, so the thumb stopped " +
                    "following your finger. The rule that decides who owns a drag " +
                    "now measures from where the finger landed and settles once.",
            ),
        ),
        ReleaseNote(
            versionCode = 24,
            versionName = "2.6.0",
            headline = "Creator grew, Music was rebuilt, Music Pro arrived.",
            added = listOf(
                "Creator: 904 blocks across 10 languages.",
                "The Music tab, rebuilt - a real library, queue, and playback " +
                    "that keeps going with the app closed.",
                "Music Pro: a DJ mixer with two decks, an equaliser and effects, " +
                    "and a way to hand a search to any music app on the phone.",
            ),
        ),
    )

    /** The notes for the build that is running, or null if there are none. */
    val current: ReleaseNote? get() = ALL.firstOrNull { it.versionCode == BuildConfig.VERSION_CODE }

    private const val PREFS = "pycmd-release-notes"
    private const val KEY_SEEN = "seen-version"

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /**
     * Whether the what's-new screen is due.
     *
     * Not on a fresh install. Somebody who has never used PyCmd does not want
     * a list of what changed since a version they never had; they want the
     * console. So the first launch records the version silently and the screen
     * appears the first time that recorded number is behind.
     */
    fun due(context: Context): ReleaseNote? {
        val seen = prefs(context).getInt(KEY_SEEN, 0)
        val running = BuildConfig.VERSION_CODE
        if (seen == 0) {
            markSeen(context)
            return null
        }
        if (seen >= running) return null
        return current
    }

    /** Called when Read is pressed, and after a fresh install. */
    fun markSeen(context: Context) {
        prefs(context).edit { putInt(KEY_SEEN, BuildConfig.VERSION_CODE) }
    }

    /** For the System tab's "show me again" row, which ignores whether it is due. */
    fun forVersion(code: Int): ReleaseNote? = ALL.firstOrNull { it.versionCode == code }
}

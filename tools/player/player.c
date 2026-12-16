/* PyCmd game player for Windows.
 *
 * A game exported from PyCmd Creator as .exe is this program with the game's web page added to
 * its end. Started, it writes the page to %LOCALAPPDATA%\PyCmd Games\<game>\index.html and opens it
 * in an app window of Microsoft Edge (part of every Windows 10 and 11): no address bar, no tabs,
 * just the game. No Edge: Chrome. Neither: the default browser.
 *
 * The end of the file:  [page][title, UTF-8][u32 title length][u64 page length]["PYCMDGM1"]
 * `game.exe --extract out.html` only writes the page out (the tests use it).
 *
 * Build: tools/player/build.sh (zig cc, from Linux or anywhere)
 */
#define WIN32_LEAN_AND_MEAN
#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#include <windows.h>
#include <shellapi.h>
#include <stdint.h>
#include <string.h>
#include <wchar.h>

/* bounded and always ended, for arrays: wsprintfW stops at 1024 characters, which a long path can pass */
#define FMT(buf, ...) do { _snwprintf(buf, sizeof(buf) / sizeof(buf[0]) - 1, __VA_ARGS__); buf[sizeof(buf) / sizeof(buf[0]) - 1] = 0; } while (0)

static const char MAGIC[8] = {'P', 'Y', 'C', 'M', 'D', 'G', 'M', '1'};

static void fail(const wchar_t *msg) {
    MessageBoxW(NULL, msg, L"PyCmd game", MB_ICONERROR | MB_OK);
    ExitProcess(1);
}

static void *grab(size_t n) {
    void *p = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, n + 2);
    if (!p) fail(L"Not enough memory to start this game.");
    return p;
}

static int read_at(HANDLE f, int64_t off, void *buf, uint64_t n) {
    LARGE_INTEGER at;
    at.QuadPart = off;
    if (!SetFilePointerEx(f, at, NULL, FILE_BEGIN)) return 0;
    uint64_t total = 0;
    while (total < n) {
        DWORD got = 0, want = (DWORD)((n - total) > 0x1000000 ? 0x1000000 : (n - total));
        if (!ReadFile(f, (char *)buf + total, want, &got, NULL) || !got) return 0;
        total += got;
    }
    return 1;
}

static int write_all(const wchar_t *path, const char *data, uint64_t n) {
    HANDLE f = CreateFileW(path, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (f == INVALID_HANDLE_VALUE) return 0;
    uint64_t total = 0;
    while (total < n) {
        DWORD put = 0, want = (DWORD)((n - total) > 0x1000000 ? 0x1000000 : (n - total));
        if (!WriteFile(f, data + total, want, &put, NULL) || !put) { CloseHandle(f); return 0; }
        total += put;
    }
    CloseHandle(f);
    return 1;
}

static int is_file(const wchar_t *p) {
    DWORD a = GetFileAttributesW(p);
    return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY);
}

/* Edge first (every Windows 10/11 has it), then Chrome: where Windows says they are, then where they usually are. */
static int find_browser(wchar_t *out, DWORD cap) {
    const wchar_t *keys[] = {L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe",
                             L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe"};
    const wchar_t *rels[] = {L"\\Microsoft\\Edge\\Application\\msedge.exe", L"\\Google\\Chrome\\Application\\chrome.exe"};
    const wchar_t *envs[] = {L"ProgramFiles(x86)", L"ProgramFiles", L"LOCALAPPDATA"};
    HKEY roots[] = {HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER};
    for (int k = 0; k < 2; k++) {
        for (int r = 0; r < 2; r++) {
            DWORD size = cap * sizeof(wchar_t);
            if (RegGetValueW(roots[r], keys[k], NULL, RRF_RT_REG_SZ, NULL, out, &size) == ERROR_SUCCESS && is_file(out)) return 1;
        }
        for (int e = 0; e < 3; e++) {
            wchar_t base[MAX_PATH];
            DWORD n = GetEnvironmentVariableW(envs[e], base, MAX_PATH);
            if (!n || n >= MAX_PATH) continue;
            if (wcslen(base) + wcslen(rels[k]) + 1 > cap) continue;
            wcscpy(out, base);
            wcscat(out, rels[k]);
            if (is_file(out)) return 1;
        }
    }
    return 0;
}

static uint64_t fnv(const char *p, uint64_t n) {
    uint64_t h = 1469598103934665603ULL;
    for (uint64_t i = 0; i < n; i++) { h ^= (unsigned char)p[i]; h *= 1099511628211ULL; }
    return h;
}

/* file:///C:/Users/me/AppData/Local/PyCmd%20Games/... */
static void to_url(const wchar_t *path, wchar_t *url, size_t cap) {
    size_t j = 0;
    const wchar_t *head = L"file:///";
    while (*head && j + 1 < cap) url[j++] = *head++;
    for (const wchar_t *c = path; *c && j + 4 < cap; c++) {
        if (*c == L'\\') url[j++] = L'/';
        else if (*c == L' ' || *c == L'#' || *c == L'%' || *c == L'?') {
            wchar_t hex[4];
            FMT(hex, L"%%%02X", (unsigned)*c);
            url[j++] = hex[0]; url[j++] = hex[1]; url[j++] = hex[2];
        } else url[j++] = *c;
    }
    url[j] = 0;
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, LPWSTR cmd, int show) {
    (void)inst; (void)prev; (void)cmd; (void)show;
    wchar_t self[4096];
    DWORD n = GetModuleFileNameW(NULL, self, 4096);
    if (!n || n >= 4096) fail(L"This game could not find itself on the disk.");
    HANDLE f = CreateFileW(self, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
    if (f == INVALID_HANDLE_VALUE) fail(L"This game could not read itself.");
    LARGE_INTEGER size;
    GetFileSizeEx(f, &size);
    unsigned char tail[20];
    if (size.QuadPart < 64 || !read_at(f, size.QuadPart - 20, tail, 20) || memcmp(tail + 12, MAGIC, 8) != 0)
        fail(L"This is the PyCmd game player with no game in it.\n\nMake a game in PyCmd Creator and use File > Export > Windows app.");
    uint32_t title_len;
    uint64_t page_len;
    memcpy(&title_len, tail, 4);
    memcpy(&page_len, tail + 4, 8);
    int64_t start = size.QuadPart - 20 - (int64_t)title_len - (int64_t)page_len;
    if (title_len > 4096 || start < 0) fail(L"This game file is damaged.");
    char *page = grab(page_len), *title = grab(title_len);
    if (!read_at(f, start, page, page_len) || !read_at(f, start + (int64_t)page_len, title, title_len)) fail(L"This game file is damaged.");
    CloseHandle(f);

    int argc = 0;
    wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (argv && argc >= 3 && wcscmp(argv[1], L"--extract") == 0) return write_all(argv[2], page, page_len) ? 0 : 2;

    /* the folder: its name is the title (made safe) and a fingerprint of the page, so two games never share one */
    int wn = MultiByteToWideChar(CP_UTF8, 0, title, (int)title_len, NULL, 0);
    wchar_t *name = grab((size_t)(wn + 1) * sizeof(wchar_t));
    MultiByteToWideChar(CP_UTF8, 0, title, (int)title_len, name, wn);
    for (int i = 0; i < wn; i++) if (wcschr(L"\\/:*?\"<>|", name[i]) || name[i] < 32) name[i] = L'_';
    if (wn > 60) name[60] = 0;
    if (!name[0]) wcscpy(name, L"game");
    wchar_t base[MAX_PATH];
    DWORD bn = GetEnvironmentVariableW(L"LOCALAPPDATA", base, MAX_PATH);
    if (!bn || bn >= MAX_PATH) { bn = GetTempPathW(MAX_PATH, base); if (!bn) fail(L"There is nowhere to put the game."); }
    static wchar_t dir[4096], file[4096], profile[4096], url[8192], browser[4096], line[16384];
    FMT(dir, L"%ls\\PyCmd Games", base);
    CreateDirectoryW(dir, NULL);
    FMT(dir, L"%ls\\PyCmd Games\\%ls-%08x", base, name, (unsigned)(fnv(page, page_len) & 0xffffffffu));
    CreateDirectoryW(dir, NULL);
    FMT(file, L"%ls\\index.html", dir);
    if (!write_all(file, page, page_len)) fail(L"The game could not be written to the disk.");
    FMT(profile, L"%ls\\browser", dir);
    to_url(file, url, 8192);

    if (find_browser(browser, 4096)) {
        FMT(line, L"\"%ls\" --app=\"%ls\" --user-data-dir=\"%ls\" --no-first-run --no-default-browser-check --disable-features=Translate --window-size=1100,760",
                  browser, url, profile);
        STARTUPINFOW si;
        PROCESS_INFORMATION pi;
        ZeroMemory(&si, sizeof si);
        si.cb = sizeof si;
        ZeroMemory(&pi, sizeof pi);
        if (CreateProcessW(browser, line, NULL, NULL, FALSE, 0, NULL, dir, &si, &pi)) {
            CloseHandle(pi.hThread);
            CloseHandle(pi.hProcess);
            return 0;
        }
    }
    if ((INT_PTR)ShellExecuteW(NULL, L"open", file, NULL, dir, SW_SHOWNORMAL) <= 32)
        fail(L"No browser was found to play this game in. Install Microsoft Edge or Chrome.");
    return 0;
}

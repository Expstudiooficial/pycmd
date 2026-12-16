# jniLibs: the programs behind PyCmd's Linux terminal

Android only lets an app run programs that came inside its APK (and lands them in
`nativeLibraryDir`), so these are named `lib*.so` even though `libproot.so` is a program.

| File | What it is |
|---|---|
| `libproot.so` | proot 5.1.107.105 from Termux (`proot_5.1.107.105_<arch>.deb`): runs Linux in a folder without root |
| `libproot-loader.so`, `libproot-loader32.so` | proot's loader: proot hands every Linux program to it instead of asking Android to run it |
| `libtalloc.so` | libtalloc 2.5.0 from Termux, which proot uses |
| `libandroid-shmem.so` | libandroid-shmem 0.7 from Termux, which proot uses |

Taken from packages.termux.dev (checksums matched the repository index), then
`patchelf --replace-needed libtalloc.so.2 libtalloc.so --remove-rpath` on proot and
`--set-soname libtalloc.so` on talloc so they find each other in `nativeLibraryDir`.
proot is GPL-2.0, talloc LGPL-3.0: source at https://github.com/termux/proot and https://talloc.samba.org.
The Linux itself (Alpine or Ubuntu) is downloaded by the app when asked, never shipped.

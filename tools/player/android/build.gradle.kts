// The Android game player: a tiny app (one Activity, one WebView, no libraries) that plays
// assets/game.html. PyCmd ships the built APK as assets/web/export/player.apk; exporting a game
// puts the game into a copy, gives it its own name and package, and signs it on the device
// (app/src/main/python/pycmd_export.py). Rebuild with tools/player/build_apk.sh.
plugins {
    alias(libs.plugins.android.application)
}

android {
    namespace = "com.pycmd.player"
    compileSdk = 35
    defaultConfig {
        // The export renames this, so every game is its own app.
        applicationId = "com.pycmd.game.template"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")   // replaced by the export's own signature
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }
}

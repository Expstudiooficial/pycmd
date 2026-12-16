pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "PyCmd"
include(":app")

// The Android game player that Creator's "Export as Android app" fills in (tools/player).
// Only part of the build when asked for: tools/player/build_apk.sh passes -Ppycmd.player=1.
if (providers.gradleProperty("pycmd.player").isPresent) {
    include(":player")
    project(":player").projectDir = file("tools/player/android")
}

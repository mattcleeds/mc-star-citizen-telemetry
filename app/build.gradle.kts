plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.google.protobuf")
}

fun runGitCommand(vararg args: String): String? = try {
    val proc = ProcessBuilder(listOf("git") + args)
        .directory(rootProject.projectDir)
        .redirectErrorStream(true)
        .start()
    val output = proc.inputStream.bufferedReader().readText().trim()
    if (proc.waitFor() == 0 && output.isNotEmpty()) output else null
} catch (_: Exception) {
    null
}

data class BaseVersionConfig(val major: Int, val minor: Int, val patch: Int, val patchOffset: Int)

fun readBaseVersion(): BaseVersionConfig {
    val file = rootProject.file("version.json")
    if (!file.exists()) return BaseVersionConfig(1, 0, 0, 0)
    val text = file.readText()
    fun intField(name: String, fallback: Int): Int =
        Regex("\"$name\"\\s*:\\s*(-?\\d+)").find(text)?.groupValues?.get(1)?.toIntOrNull() ?: fallback
    return BaseVersionConfig(
        major = intField("major", 1),
        minor = intField("minor", 0),
        patch = intField("patch", 0),
        patchOffset = intField("patchOffset", 0)
    )
}

val baseVer = readBaseVersion()
val gitIsShallow = runGitCommand("rev-parse", "--is-shallow-repository")
// Use --first-parent so each merged PR to main increments patch by exactly +1
val gitCommitCount = if (gitIsShallow == "false") {
    runGitCommand("rev-list", "--first-parent", "--count", "HEAD")?.toIntOrNull()
} else {
    null
}
val resolvedPatch = if (gitCommitCount != null && gitCommitCount > 0) {
    (gitCommitCount + baseVer.patchOffset).coerceAtLeast(0)
} else {
    baseVer.patch
}
val resolvedGitCommit = runGitCommand("rev-parse", "--short", "HEAD").orEmpty()
val resolvedVersionName = "${baseVer.major}.${baseVer.minor}.$resolvedPatch"
val resolvedVersionCode = (baseVer.major * 10000 + baseVer.minor * 100 + resolvedPatch).coerceAtLeast(1)
val resolvedVersionDisplay = "v$resolvedVersionName"

android {
    namespace = "com.sctelemetry.mfd"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.sctelemetry.mfd"
        // Android 8.1.0 Oreo (API 27) for Samsung Galaxy Tab A 2016
        minSdk = 27
        targetSdk = 34
        versionCode = resolvedVersionCode
        versionName = resolvedVersionName

        buildConfigField("String", "GIT_COMMIT", "\"$resolvedGitCommit\"")
        buildConfigField("String", "APP_VERSION_DISPLAY", "\"$resolvedVersionDisplay\"")

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        viewBinding = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/INDEX.LIST",
                "META-INF/io.netty.versions.properties",
                "META-INF/DEPENDENCIES",
                "META-INF/LICENSE*",
                "META-INF/NOTICE*"
            )
        }
    }
}

protobuf {
    protoc {
        artifact = "com.google.protobuf:protoc:3.25.3"
    }
    plugins {
        create("grpc") {
            artifact = "io.grpc:protoc-gen-grpc-java:1.62.2"
        }
    }
    generateProtoTasks {
        all().forEach { task ->
            task.builtins {
                create("java") {
                    option("lite")
                }
            }
            task.plugins {
                create("grpc") {
                    option("lite")
                }
            }
        }
    }
}

dependencies {
    // Lean AndroidX footprint — no Compose, no Material3 bloat
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.appcompat:appcompat:1.6.1")

    // Coroutines for non-blocking gRPC & reconnect loop
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.7.3")

    // Lightweight pure-Java gRPC + Protobuf Lite (zero JNI overhead on ARMv8/Exynos)
    implementation("io.grpc:grpc-okhttp:1.62.2")
    implementation("io.grpc:grpc-protobuf-lite:1.62.2")
    implementation("io.grpc:grpc-stub:1.62.2")
    implementation("com.google.protobuf:protobuf-javalite:3.25.3")
    compileOnly("org.apache.tomcat:annotations-api:6.0.53")

    testImplementation("junit:junit:4.13.2")
}

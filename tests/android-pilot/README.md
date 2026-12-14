# Android reference parity

Run from the repository root on Node 24 and Kotlin/JVM 2.1.20. Set SERIALIZATION_CP to the kotlinx-serialization JSON and core JVM jars 1.8.1.

```sh
node --import tsx tests/android-pilot/desktopCases.mjs > /tmp/studyflow-desktop-cases.json
kotlinc tests/android-pilot/*.kt -cp "$SERIALIZATION_CP" -d /tmp/studyflow-replay.jar
kotlin -cp "/tmp/studyflow-replay.jar:$SERIALIZATION_CP" ReplayKt /tmp/studyflow-desktop-cases.json
```

This verifies the Kotlin reference against the desktop chart and shared fixtures. It does not invoke the Android app or exercise process death.

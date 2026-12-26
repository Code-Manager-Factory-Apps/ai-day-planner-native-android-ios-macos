# Preserve JNI entry points invoked by the Dayloom Rust library.
-keep class app.dayloom.planner.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

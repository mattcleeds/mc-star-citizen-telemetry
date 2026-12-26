# Keep gRPC OkHttp & Protobuf Lite classes needed by reflection/service loading
-keep class io.grpc.okhttp.** { *; }
-keep class io.grpc.internal.** { *; }
-keep class * extends com.google.protobuf.GeneratedMessageLite { *; }
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.animal_sniffer.**
-dontwarn com.google.errorprone.annotations.**
-dontwarn io.perfmark.**
-dontwarn com.squareup.okhttp.**
-dontwarn javax.naming.**

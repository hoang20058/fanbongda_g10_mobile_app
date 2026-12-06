# Giữ lớp @Serializable cho kotlinx.serialization (khi bật minify)
-keepattributes *Annotation*, InnerClasses
-keepclassmembers class vn.btl.fanbongda.data.** {
    *** Companion;
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class vn.btl.fanbongda.data.**$$serializer { *; }

#!/usr/bin/env bash
# 不用 Gradle，直接用 Android SDK 自带的工具打包 APK。本地和 GitHub Actions 都用它。
#
# 需要的环境变量：
#   ANDROID_HOME  Android SDK 目录（里面要有 platforms/android-34 和 build-tools/34.0.0）
#   KS_FILE       签名密钥文件；KS_PASS 密钥密码（不设就用调试签名）
#   VERSION_CODE / VERSION_NAME  覆盖版本号（可选）
set -euo pipefail
cd "$(dirname "$0")"

SDK="${ANDROID_HOME:?请设置 ANDROID_HOME}"
BT="$SDK/build-tools/34.0.0"
JAR="$SDK/platforms/android-34/android.jar"
# 版本号写在 VERSION_CODE / VERSION_NAME 两个文件里；每次发新版两个都要加
VERSION_CODE="${VERSION_CODE:-$(cat VERSION_CODE)}"
VERSION_NAME="${VERSION_NAME:-$(cat VERSION_NAME)}"
EXE=""; BAT=""
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) EXE=".exe"; BAT=".bat" ;; esac

rm -rf build && mkdir -p build/gen build/classes build/dex

"$BT/aapt2$EXE" compile --dir res -o build/res.zip
"$BT/aapt2$EXE" link -I "$JAR" --manifest AndroidManifest.xml --java build/gen \
  --min-sdk-version 28 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" \
  -o build/unsigned.apk build/res.zip

find src build/gen -name '*.java' > build/sources.txt
javac -encoding UTF-8 --release 11 -Xlint:-options -classpath "$JAR" -d build/classes @build/sources.txt 2>&1 \
  | grep -v "^Note:" || true
[ -n "$(find build/classes -name '*.class')" ] || { echo "Java 编译失败"; exit 1; }

"$BT/d8$BAT" --release --min-api 28 --lib "$JAR" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && "$BT/aapt$EXE" add ../unsigned.apk classes.dex >/dev/null)

"$BT/zipalign$EXE" -f -p 4 build/unsigned.apk build/aligned.apk

if [ -n "${KS_FILE:-}" ]; then
  "$BT/apksigner$BAT" sign --ks "$KS_FILE" --ks-pass env:KS_PASS --key-pass env:KS_PASS --out build/kuoyin.apk build/aligned.apk
else
  DBG="build/debug.keystore"
  keytool -genkeypair -keystore "$DBG" -storepass android -keypass android -alias debug \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=debug" >/dev/null 2>&1
  "$BT/apksigner$BAT" sign --ks "$DBG" --ks-pass pass:android --out build/kuoyin.apk build/aligned.apk
fi
"$BT/apksigner$BAT" verify build/kuoyin.apk
ls -l build/kuoyin.apk

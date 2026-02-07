# DuoQuestRPG Android App

## Что сделано
- WebView-обёртка для твоего веб-приложения.
- Firebase FCM для push-уведомлений.
- Автоматическая передача FCM token в JS (`window.saveFcmToken`).
- Поддержка deep link для invite (`?invite=TOKEN`).

## Как собрать APK
1) Открой Android Studio → Open `android/` папку.
2) Дождись Gradle sync.
3) Build → Build Bundle(s) / APK(s) → Build APK(s).
4) APK будет в `android/app/build/outputs/apk/debug/app-debug.apk`.

## Как работает
- При старте WebView загружает твой сайт.
- После загрузки страницы получает FCM token и вызывает `window.saveFcmToken(token)`.
- Если приложение открыто через deep link (например из QR), вызовет `window.handleInviteFromNative(token)`.

## Что нужно в JS
- `window.saveFcmToken = (token) => { ... }` — сохранить token.
- `window.handleInviteFromNative = (token) => { ... }` — обработать invite (аналогично `handleInviteLinkIfPresent`).

## Firebase
- `google-services.json` уже в `android/app/`.
- Project ID: `giuna17-duoquest-rpg` (если ты выбрал другой — замени в MainActivity.kt).

## Разрешения
- INTERNET
- POST_NOTIFICATIONS (для push)

## Customization
- Замени URL в `MainActivity.kt` на твой, если нужно.
- Package name: `com.giuna17.duoquestrpg` (уже обновлён во всех файлах).

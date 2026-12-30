# APK Android do Ludo Online

O jogo é empacotado para Android com **Capacitor 7** (`@capacitor/core`, `@capacitor/cli`, `@capacitor/android`), reaproveitando a build do Vite em `dist/`.

## Arquivos principais

- `capacitor.config.json`: `appId` `com.reludo.ludo`, nome `Ludo Online`, `webDir: "dist"` e `androidScheme: "https"`.
- `android/`: projeto nativo gerado pelo Capacitor.
- `scripts/generate-android-assets.py`: gera ícones adaptativos/legados e telas de splash com a identidade visual do jogo (requer Pillow).
- `public/downloads/ludo-online.apk`: APK instalável publicado junto com a versão web.
- Botão **Baixar APK Android** no menu inicial (`src/scenes/MenuScene.js`): aparece apenas na versão web e baixa `./downloads/ludo-online.apk`. No app nativo o botão é oculto automaticamente via `Capacitor.isNativePlatform()`.

## Como gerar novamente

Pré-requisitos: Node.js, JDK 21, Android SDK com `platforms/android-35` e `build-tools/35.0.0`.

```powershell
# 1. Configurar SDK/JDK (ajuste os caminhos conforme sua máquina)
$env:JAVA_HOME = 'C:\Android\jdk21'
$env:ANDROID_HOME = 'C:\Android\Sdk'
Set-Content android\local.properties 'sdk.dir=C\:\\Android\\Sdk'

# 2. (Opcional) regerar ícones e splash
python scripts/generate-android-assets.py

# 3. Compilar web e sincronizar com o projeto Android
npm run build
npx cap sync android

# 4. Gerar o APK
cd android
.\gradlew.bat assembleDebug
```

O APK fica em `android/app/build/outputs/apk/debug/app-debug.apk`. Copie-o para `public/downloads/ludo-online.apk` antes de publicar a versão web.

> Importante: o APK gerado está assinado com a chave de **debug** do Android (instalável em qualquer aparelho, ideal para testes e distribuição direta). A criação de um keystore de release personalizado foi bloqueada pela política de segurança do ambiente; para publicar na Play Store no futuro, gere um keystore próprio e configure `android/keystore.properties` (já suportado por `android/app/build.gradle`, fora do Git).

## Observações

- O app nativo bloqueia a orientação em modo retrato (`android:screenOrientation="portrait"`).
- O `AndroidManifest.xml` já inclui a permissão `INTERNET`, necessária para o multiplayer online via Supabase.
- Os assets web ficam em `android/app/src/main/assets/public` (ignorados pelo Git). O APK de download não é copiado para dentro do app nativo.
- O APK atual tem cerca de 9 MB e o pacote é `com.reludo.ludo` (versão 1.0, `versionCode` 1).

# FartRaft 3D

A chaotic 4-player low-poly 3D river rafting party game built with **Vite + TypeScript + Three.js**, **Firebase Realtime Database**, and **Capacitor Android** (`com.fartraft.game`), compiled automatically via **GitHub Actions CI**.

Inspired by *Fart Together* — 4 friends cling to the four edges of a shaky wooden raft (North, East, South, West) and propel it down winding rivers using timed gas thrusts, off-center yaw torque, and well-timed teammate slaps.

---

## Features

- **Procedural Low-Poly 3D World (Three.js):**
  - Animated river plane with scrolling vertex ripples & foam lines
  - Raised grassy riverbanks, pine & broadleaf trees, wooden slalom gates, floating hazard logs, jagged rock colliders, and a checkered 3D **Finish Line Arch**
  - Lashed driftwood raft with woven rope meshes, pitch/roll tilt, and damage red flash
  - 4 color-coded clinging characters (Green, Purple, Yellow, Pink) with squash-and-stretch bursts, charge glow, kicking feet, and slap stun stars
  - Pooled volumetric particle clouds (colored fart plumes, brown sputter puffs, white water splashes, slap sparks)
- **60 FPS Fixed-Timestep Physics:**
  - Horizontal thrust impulse opposite each edge + yaw torque ($\tau = r \times F$) + brief pitch/roll lean
  - Water linear/angular damping + river current following the river curve
  - **Tap / Hold & Release** gas pressure charging, empty-tank **Sputter Penalty** (1.5s lockout + brown cloud), and **Slap Teammate** (3s cooldown, 1s gas disable)
  - 3 deterministically seeded courses using a shared `courseSeed`: **Sunlit Creek**, **Boulder Rapids**, and **Narrow Gorge**
- **Graceful Offline Fallback:**
  - Works immediately with **zero** Firebase credentials in `.env`, automatically enabling **Local 4-Corner Test Mode** with a clear status badge
- **Android Packaging & Deep Links:**
  - Capacitor (`@capacitor/core`, `@capacitor/android`, `@capacitor/share`, `@capacitor/app`)
  - Package: `com.fartraft.game` · Min SDK `26` · Target/Compile SDK `35`
  - Shareable invite links (`fartraft://join/<ROOM_CODE>`) registered in `AndroidManifest.xml`

---

## Quick Start (Local Web Dev)

```bash
npm install
npm run dev
```

On desktop, you can also test **Local 4-Corner Test Mode** with keyboard keys:
- `W` / `ArrowUp` → South (`S`) Boost Forward
- `S` / `ArrowDown` → North (`N`) Brake / Reverse
- `A` / `ArrowLeft` → East (`E`) Push Left
- `D` / `ArrowRight` → West (`W`) Push Right
- `Space` → Active seat fart (in Online Mode)

---

## 1. Configuring Firebase Online Multiplayer (`.env`)

Copy `.env.example` to `.env` and fill in your Firebase project values (Create a **Realtime Database** inside the Firebase Console):

```bash
cp .env.example .env
```

```env
VITE_FIREBASE_API_KEY=your-api-key
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_DATABASE_URL=https://your-project-default-rtdb.firebaseio.com
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_STORAGE_BUCKET=your-project.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=000000000000
VITE_FIREBASE_APP_ID=1:000000000000:web:000000000000
```

For GitHub Actions CI builds, add the same 7 keys under **Settings → Secrets and variables → Actions** in your GitHub repository.

If these variables are left blank, the app builds and runs smoothly in **Local 4-Corner Test Mode**.

---

## 2. Firebase Realtime Database Test Security Rules

While testing with friends over mobile data, you can paste these rules into **Firebase Console → Realtime Database → Rules**.

```json
{
  "rules": {
    "rooms": {
      "$roomCode": {
        ".read": true,
        "meta": {
          ".write": "!data.exists() || data.child('hostId').val() === newData.child('hostId').val() || newData.child('hostDisconnected').val() === true"
        },
        "members": {
          "$playerId": {
            ".write": true
          }
        },
        "state": {
          ".write": true
        },
        "players": {
          ".write": true
        },
        "inputs": {
          "$seat": {
            ".write": "$seat === 'N' || $seat === 'E' || $seat === 'S' || $seat === 'W'"
          }
        }
      }
    }
  }
}
```

> **Note:** For a public production release, enable Firebase Anonymous Authentication and scope writes so only `auth.uid === root.child('rooms/'+$roomCode+'/meta/hostId').val()` can write `state` and `players`, and each guest can only write their own `inputs/$seat` and `members/$playerId`.

---

## 3. Custom `.ogg` Sound Files (`public/audio/`)

`AudioManager` uses the Web Audio API with randomized pitch shifting (`0.85`–`1.15`) and checks `public/audio/` for optional sample overrides:

- `public/audio/fart_short.ogg`
- `public/audio/fart_long.ogg`
- `public/audio/sputter.ogg`
- `public/audio/slap.ogg`
- `public/audio/splash.ogg`

Drop any of those `.ogg` files into `public/audio/` and run `npm run build` (plus `npx cap sync android`). Any missing or unreadable file automatically falls back to the built-in synthesized comedic Web Audio sound effect so the game always has crisp, low-latency audio out of the box.

---

## Building the Android APK

### Via GitHub Actions CI (Automatic)
Push or open a PR to `main`. The workflow at `.github/workflows/build.yml`:
1. Installs Node 20 and runs `npm ci && npm run build`
2. Syncs Capacitor (`npx cap sync android`)
3. Sets up JDK 17 + Android SDK
4. Runs `./gradlew assembleDebug` in `android/`
5. Uploads **`fartraft-3d-debug-apk`** (`app-debug.apk`) as a workflow artifact

### Locally
```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

Output APK: `android/app/build/outputs/apk/debug/app-debug.apk`

---

## Enabling GitHub Pages Cross-Play

The exact same Vite + Three.js build deploys to GitHub Pages so players on **iOS Safari**, **Android Chrome**, and **Desktop** can join the same Firebase Realtime Database rooms as Android APK players:

1. In your GitHub repository, open **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. *(Optional, for online rooms)* Under **Settings → Secrets and variables → Actions**, add the 7 `VITE_FIREBASE_*` keys listed above. Without them, the web build still deploys cleanly in **Local 4-Corner Test Mode**.
4. Push to `main` (or trigger `.github/workflows/deploy.yml` manually from the **Actions** tab). Your live web build will be published at:
   `https://<username>.github.io/fartraft-3d/`
5. Share invite links directly from any Lobby screen — web browsers share `?room=CODE` HTTPS links via `navigator.share` (with clipboard copy fallback), and the Android APK shares that same HTTPS URL alongside the 5-character room code so iPhone friends can tap straight into your lobby.
6. On iPhone/Android browsers, use **Add to Home Screen** for full-screen PWA play (powered by `public/manifest.json` and Apple web-app meta tags).


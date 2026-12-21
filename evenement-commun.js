// Fonctions communes à la page de l'organisateur (organiser.html) et à celle des joueurs (evenement.html)
import { getDoc, doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

export const MODES = {
  deplacements: { titre: 'Avec déplacements', icone: '🚶', aide: "Explore la rue en Street View et observe la photo." },
  pano:         { titre: 'Sans déplacements (vue 360°)', icone: '🔄', aide: "Tourne sur toi-même, sans te déplacer." },
  photo:        { titre: 'Sans déplacements, sans 360°', icone: '🖼️', aide: "Une seule photo pour trouver le lieu." }
};

export const DUREES_DEFAUT = { intro: 8, question: 120, resultat: 60 };
export const NB_PAR_MODE = 3;

// ---------- Points ----------
// Proximité : 1000 points si on est tout près, puis décroissance régulière jusqu'à 0 au rayon limite.
// Rapidité : bonus jusqu'à 150 points, proportionnel à la proximité (un clic au hasard ne rapporte rien).
export const BAREME = { max: 1000, bonusMax: 150, raideur: 5, rayonSuisse: 300000, rayonPanoDefaut: 1000 };

export function rayonMetres(type, region) {
  return type === 'pano' ? ((region && region.rayon) || BAREME.rayonPanoDefaut) : BAREME.rayonSuisse;
}
export function distanceM(lat1, lon1, lat2, lon2) {
  const R = 6371000, r = x => x * Math.PI / 180, dLat = r(lat2 - lat1), dLon = r(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
export function pointsProximite(distM, rayon) {
  if (distM >= rayon) return 0;
  return Math.round(BAREME.max * Math.exp(-BAREME.raideur * distM / rayon));
}
export function bonusRapidite(pointsProx, secondes, duree) {
  return Math.round(BAREME.bonusMax * (pointsProx / BAREME.max) * Math.max(0, 1 - secondes / duree));
}
export function formatDistance(m) { return m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(m < 10000 ? 2 : 1) + ' km'; }

// ---------- Décomptes ----------
// Avant le départ : en minutes, puis en secondes pendant la dernière minute.
export function formatDecompteDepart(sec) {
  sec = Math.max(0, Math.ceil(sec));
  return sec > 60 ? Math.ceil(sec / 60) + ' min' : sec + ' s';
}
export function formatChrono(sec) {
  sec = Math.max(0, Math.ceil(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  return (m < 10 ? '0' + m : m) + ':' + (s < 10 ? '0' + s : s);
}

// ---------- Lieux ----------
// Charge lieux.json et applique les corrections de coordonnées faites dans l'administration
export async function chargerLieux(db) {
  const L = await (await fetch('lieux.json', { cache: 'no-store' })).json();
  try {
    const s = await getDoc(doc(db, 'config', 'corrections'));
    if (s.exists()) {
      const c = s.data();
      const appliquer = (pre, l) => { const v = c[pre + l.id]; if (v && typeof v.lat === 'number' && typeof v.lon === 'number') { l.lat = v.lat; l.lon = v.lon; } };
      (L.standard || []).forEach(l => appliquer('s_', l));
      (L.avance || []).forEach(l => appliquer('a_', l));
      ((L.pano && L.pano.regions) || []).forEach(r => r.lieux.forEach(l => appliquer('p_' + r.id + '_', l)));
    }
  } catch (e) { console.warn('Corrections indisponibles', e); }
  return L;
}

// Clés : s_12 (avec déplacements), a_5 (sans 360°), p_tramelan_20 (vue 360°)
export function indexerLieux(L) {
  const idx = {};
  (L.standard || []).forEach(l => idx['s_' + l.id] = { ...l, type: 'deplacements' });
  (L.avance || []).forEach(l => idx['a_' + l.id] = { ...l, type: 'photo' });
  ((L.pano && L.pano.regions) || []).forEach(r => r.lieux.forEach(l => idx['p_' + r.id + '_' + l.id] = { ...l, type: 'pano', region: r }));
  return idx;
}

// ---------- Horloge du serveur ----------
// Écrit un horodatage serveur (via ecrire) et le relit : renvoie (heure serveur - heure locale) en ms.
export function mesurerDecalage(ref, champ, ecrire) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    let fini = false, off = () => {};
    const p = ecrire();   // l'écriture locale est enregistrée avant l'écoute : on attend la confirmation du serveur
    off = onSnapshot(ref, { includeMetadataChanges: true }, snap => {
      if (fini || snap.metadata.hasPendingWrites || !snap.exists()) return;
      const v = snap.data()[champ];
      if (!v || !v.toMillis) return;
      fini = true; off();
      resolve(v.toMillis() - (t0 + Date.now()) / 2);
    });
    Promise.resolve(p).catch(e => { if (!fini) { fini = true; off(); reject(e); } });
  });
}

// Minuteur régulier qui résiste à la mise en arrière-plan de l'onglet (via un Worker)
export function creerTicker(cb, ms = 500) {
  try {
    const w = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(1),' + ms + ')'], { type: 'text/javascript' })));
    w.onmessage = () => cb();
    return () => w.terminate();
  } catch (e) {
    const id = setInterval(cb, ms);
    return () => clearInterval(id);
  }
}

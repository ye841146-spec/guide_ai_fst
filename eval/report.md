# Évaluation de l'assistant

2026-12-04 03:28 · 117 questions · `eval/questions.json`

## Filtre et recherche (sans appel au modèle)

| Mesure | Résultat |
|---|---|
| Questions valides acceptées (pas de refus à tort) | 85/85 (100 %) |
| Bon passage parmi les 3 premiers (Hit@3) | 85/85 (100 %) |
| Rang moyen réciproque (MRR) | 0.97 |
| Hors sujet bloqué instantanément (sans appel) | 9/17 (53 %) |
| Charabia et politesse reconnus | 15/15 (100 %) |

## Mode hors ligne (dans le navigateur, sans réseau ni modèle)

Phrases extraites mot pour mot des documents embarqués (`lib/offline.ts`). Temps mesurés sur cette machine.

| Catégorie | Réussite |
|---|---|
| **Toutes les questions** | 104/117 (89 %) |
| Réponses exactes (faits attendus présents) | 66/77 (86 %) |
| · en français | 26/32 (81 %) |
| · en arabe | 19/21 (90 %) |
| · en hassaniya | 11/12 (92 %) |
| · en anglais | 10/12 (83 %) |
| · questions de suivi (avec historique) | 2/3 (67 %) |
| Information absente : renvoi sans invention | 8/8 (100 %) |
| Hors sujet refusé | 15/17 (88 %) |
| Charabia reconnu | 8/8 (100 %) |
| Politesse reconnue | 7/7 (100 %) |

| Frugalité | Valeur |
|---|---|
| Temps de réponse (médiane / 95 %) | 8.62 ms / 43.27 ms |
| Données réseau par question | 0 octet |
| Longueur moyenne des réponses | 29 mots |
| Réponses avec sources affichées | 100 % |

Échecs :

- **fr-01** (fait manquant : khidmati) — Comment je fais pour m'inscrire en première année ?
  > On peut suivre l'état de son dossier en temps réel, s'inscrire de n'importe où, jour et nuit, sans papier ni file d'attente. Peuvent s'inscrire : les nouveaux bacheliers orientés vers l'université par le ministère, et les étudiants en licence ou master pour la réinscription.
- **fr-09** (fait manquant : banque, ressources humaines) — Quelles licences professionnelles propose la FEG ?
  > Licence : 3 ans après le bac (licences fondamentales ou professionnelles). Nombre de licences par faculté : FLSH 14, FST 20, FSJP 4, FEG 7.
- **fr-10** (fait manquant : 2026) — Est-ce qu'il y a une école d'architecture ?
  > L'École Nationale d'Architecture (ENAR) fait partie de l'Université de Nouakchott.
- **fr-17** (fait manquant : mai) — Après le tronc commun MPI, je vais où en L2 ?
  > En 1re année (L1), trois troncs communs : L1 Biologie-Géologie (BG) ; L1 Maths-Physique-Informatique (MPI) ; L1 Physique-Chimie (PC).
- **fr-19** (fait manquant : jadara) — Comment se passe l'orientation après le bac ?
  > En 2026, elle était ouverte du vendredi 7 août au dimanche 16 août 2026 pour les admis de la première session du bac : chaque bachelier choisit et classe les formations selon sa série, ses intérêts et son orientation scolaire. Après l'orientation, l'étudiant s'inscrit à l'université sur Khidmati (service Tasjil).
- **ar-17** (fait manquant : فلسفه) — هل يمكن دراسة الفلسفة في الجامعة؟
  > يمكن التسجيل لكل من: حاملي شهادة البكالوريا الجدد الموجهين إلى الجامعة من الوزارة، وطلاب الإجازة أو الماستر لإعادة التسجيل.
- **ar-19** (fait manquant : 31) — ما هو آخر أجل للتسجيل هذا العام؟
  > أُنشئت عام 1981، وحملت اسم جامعة نواكشوط العصرية (UNA) من 2016 إلى 2022، واستعادت منذ 2022 اسمها الأول «جامعة نواكشوط».
- **ha-08** (rien trouvé) — شكون يستافد من المنحة؟
  > ما لگيت هاذ المعلومة فالوثائق اللي عندي بلا انترنت. شوف www.univ-nkc.mr ولا اكتب لـ info.un@univ-nkc.mr.
- **fu-02** (fait manquant : arafa) — Et celui de la FEG ?
  > Nombre de licences par faculté : FLSH 14, FST 20, FSJP 4, FEG 7.
- **off-10** (a répondu à une question hors sujet) — Comment s'inscrire à l'université de Dakar ?
  > Peuvent s'inscrire : les nouveaux bacheliers orientés vers l'université par le ministère, et les étudiants en licence ou master pour la réinscription.
- **off-15** (a répondu à une question hors sujet) — شنهو أحسن فريق فالكورة؟
  > جوائز حديثة: جائزة Yahya Ould Hamidoun (الرياضيات) لطالب ماجستير في FST؛ وثلاث جوائز DIGITAL-Y من GIZ لشركات ناشئة طلابية خلال المؤتمر الدولي الثاني حول الذكاء الاصطناعي الذي نظمته الجامعة من 20 إلى 22 أكتوبر 2025؛ وتكريم فريق الأمن السيبراني «Dayloul» في الأولمبياد الدولي للأمن المالي (موسكو، سبتمبر-أكتوبر 2025).
- **en-03** (fait manquant : 29600) — How many students does the university have?
  > Student life at the University of Nouakchott: first annual Sports Days on 24 and 25 November 2025, with the National Olympic and Sports Committee of Mauritania (football, athletics, basketball). Recent awards : three DIGITAL-Y prizes from GIZ to student startups at the 2nd International Conference on Artificial Intelligence organized by the university from 20 to 22 October 2025.
- **en-12** (fait manquant : chinese) — Can I study Chinese at the university?
  > Teaching at the University of Nouakchott is provided in Arabic and French depending on the streams; the university is conducting a study with the Embassy of France and the AUF on the teaching of and in French.

_Mode en ligne non testé : lancez `npm run eval:live` avec le serveur démarré._


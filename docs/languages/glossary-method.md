# How the maths glossary was checked

`graph/glossary/maths-terms.yaml` holds 311 key terms: the maths a class 8–12 student or a lateral entrant meets, from number to differential equations. Each term has English, Kannada and Hindi forms, each with an ISO 15919 transliteration, plus a one-line gloss and the notation. Plan rule 22 is what it's for: key terms stay in English and are glossed the first time ("denominator = ಛೇದ / हर"). This page says how each word was checked, so a reviewer knows what to trust. Compiled 2026-11-13.

**Every entry is `needs_review: true`.** A speaker of each language must check it before a student sees it (plan Phase 7). This page makes that review faster, not unnecessary.

## The aim: the words in the student's own books

A gloss only helps if it's the word the student already met in class. So the target is:
- for Kannada, the term in Karnataka's Kannada-medium school books (KTBS), as used in the state's SSLC exam;
- for Hindi, the term in NCERT's Hindi-medium books, as used in CBSE's Hindi papers.

A dictionary translation that no textbook uses is worse than none.

## What was checked, and how

| Source | What it gave | How it was read |
|---|---|---|
| **KSEAB SSLC Model Question Paper 2023-24, Mathematics, Kannada medium (81-K)**, with its English-medium twin (81-E) | 84 Kannada terms used by the state exam board in class 10 maths: ಬಹುಪದೋಕ್ತಿ, ಶೂನ್ಯತೆ, ವರ್ಗಸಮೀಕರಣ, ಸಮಾಂತರ ಶ್ರೇಢಿ, ಸಾಮಾನ್ಯ ವ್ಯತ್ಯಾಸ, ತ್ರಿಜ್ಯ, ಸ್ಪರ್ಶಕ, ಶಂಕುವಿನ ಭಿನ್ನಕ, ವರ್ಗಾಂತರ, ಆವೃತ್ತಿ, ಸಂಚಿತ ಆವೃತ್ತಿ, ಸಂಭವನೀಯತೆ… | The PDF's text uses the old Nudi font encoding (ASCII bytes drawn as Kannada glyphs), so text extraction gives gibberish. Instead the 14 question pages were rendered to images and read, question by question, against the same question in the English paper. Example: Q26's ಕರ್ಣ is "diagonal" in 81-E. |
| **CBSE Class X Mathematics (Standard) SQP 2025-26, Hindi version** | 51 class 10 Hindi terms: हर, परिमेय संख्या, शून्यक, गुणांक, द्विघात बहुपद, समांतर श्रेढ़ी, त्रिज्यखंड, चाप, जीवा, स्पर्श रेखा, संपर्क बिंदु, माध्यिका, प्रेक्षण, प्रायिकता… | The text layer has font-mapping faults (र् for त, णि for नि), so the rendered pages were read instead. |
| **CBSE Class XII Mathematics SQP 2025-26, Hindi version**, with the English version | 47 class 12 Hindi terms: आव्यूह, कोटि, वर्ग आव्यूह, विषम सममित, व्युत्क्रम, सारणिक, संतत, वर्धमान, अवकलज, समाकलन, अवकल समीकरण, विशिष्ट हल, सदिश, स्थिति सदिश, सुसंगत क्षेत्र, व्यवरोध, उद्देश्य फलन… | Rendered pages, aligned with the English paper. |
| **V. Krishna's Alar Kannada–English dictionary** (alar.ink) | 4 Kannada words with a "(Math.)" sense: ಛೇದ = denominator, ಅಂಶ = numerator, ಅವಕಲನ = differential calculus, ಅನುಕಲನ = integration | Looked up word by word. Alar does **not** confirm ಬಹುಪದೋಕ್ತಿ or ಕಲನಶಾಸ್ತ್ರ (no entry), ಮಾತೃಕೆ (only a printing "matrix"), ಸದಿಶ (no entry) or ನಿರ್ಧಾರಕ (only "deciding"). |
| NCERT Hindi-medium chapter titles, classes 10–12 | बहुपद, समांतर श्रेढ़ियाँ, सम्मिश्र संख्याएँ, क्रमचय और संचय, अनुक्रम तथा श्रेणी, शंकु परिच्छेद, सीमा और अवकलज, सांतत्य तथा अवकलनीयता, रैखिक प्रोग्रामन… | ncert.nic.in refused the connection (an incomplete TLS certificate chain), so these come from third-party listings. That makes them supporting evidence, not proof. |
| Hindi Wikipedia, "गणित की पारिभाषिक शब्दावली" | Supporting evidence for 24 Hindi terms | Where Wikipedia and NCERT differ, NCERT wins. Wikipedia writes समान्तर श्रेणी where NCERT and CBSE write समांतर श्रेढ़ी. |

**Not reached:** the KTBS textbook site builds its PDF links in script, and the CSTT's English–Hindi maths glossary failed to download (TLS). Both are worth a second try during review. The CSTT glossary is the Government of India's standard Hindi terminology, and NCERT follows it.

## What `confidence` means

Set separately for Kannada and Hindi on every entry:
- **high**: seen in an official paper of that medium (KSEAB 81-K for Kannada; CBSE's Hindi SQPs for Hindi), or a maths sense in the Alar dictionary. The `sources` field names it.
- **medium**: the usual school term as far as we know, sometimes with supporting evidence (NCERT titles via third parties, Hindi Wikipedia), but not seen in an official paper.
- **low**: uncertain. Either the words compete, or Karnataka teaches the topic only in English. Karnataka's PU (classes 11–12) science maths and all engineering maths are taught in English. So Kannada words for matrices, vectors, calculus and differential equations aren't textbook terms a student has met; they're words for explaining. Treat them that way, and never present one as "the Kannada word".

The current totals:
- **Kannada:** 88 high, 105 medium, 118 low.
- **Hindi:** 97 high, 210 medium, 4 low. NCERT has Hindi-medium books up to class 12, so Hindi is better covered.

The four Hindi lows are BE-level linear algebra and differential equations: rank, eigenvalue, eigenvector, exact equation.

The build script enforced these rules:
- a high must cite an official source;
- a low cites none;
- every Kannada field is Kannada script and every Hindi field Devanagari (apart from the Latin letters in "n ನೇ ಪದ");
- ids and English terms are unique;
- glosses are one line in plain English.

## Findings a reviewer and the tutor should know

- **A false friend.** In the KSEAB paper, **ಕರ್ಣ means diagonal**. In Hindi, **कर्ण means hypotenuse**; the Kannada for hypotenuse is ವಿಕರ್ಣ. Never gloss one language's word with the other's. Both entries carry a note.
- **Loanwords in the official Kannada paper:** ಸಿಲಿಂಡರ್ (cylinder) and ಓಜೀವ್ (ogive) are the English words in Kannada script. The paper also writes "ಮಹತ್ತಮ ಘಾತ (ಡಿಗ್ರಿ)" for degree, adding the English in brackets. So English key terms inside Kannada sentences are already normal in Karnataka's own exam, which supports rule 22.
- **The CBSE Hindi paper keeps "HCF" in English**, and both boards' papers write sin, cos and tan in Latin letters.
- **One word, several meanings:**
  - Hindi **कोटि** is order (of a matrix, of a differential equation), ordinate, and in some texts rank.
  - Hindi **माध्यिका** is both a triangle's median and the statistical median; the CBSE 2025-26 paper uses it for both.
  - Hindi **अंश** is both numerator and degree.
  - Kannada **ಭಾಗಲಬ್ಧ** is quotient and the root of ಭಾಗಲಬ್ಧ ಸಂಖ್ಯೆ (rational number).
  - **ವರ್ಗ / वर्ग** is the square of a number, a square shape and (Hindi) a class.

  The tutor should gloss these with the English term every time, not just the first.
- **Books versus word problems:** NCERT's term is प्रायिकता, while the CBSE XII paper's word problems say संभावना ("chance"). The glossary gives प्रायिकता, with संभावना as an alternative.
- **Kannada "function"** isn't settled (ಫಲನ, ಉತ್ಪನ್ನ). Functions are a PU topic, and PU is English medium. The glossary uses ಫಲನ consistently and marks it low.

## Transliteration

ISO 15919, generated by a fixed rule from the script fields, not typed by hand, so it is consistent:
- anusvara ṁ, visarga ḥ, chandrabindu m̐;
- Kannada keeps every vowel (ಛೇದ = chēda);
- Hindi drops a word's final inherent *a*, as spoken (हर = har, कर्ण = karṇ). It keeps the vowel after a cluster ending in r, y or v (सूत्र = sūtra, सत्य = satya), and keeps medial inherent vowels. Medial vowels are often silent in speech: अवकलज is written avakalaj and said "avkalaj".

The rule was checked against 22 hand-worked cases, including ಓಜೀವ್ = ōjīv, समांतर श्रेढ़ी = samāṁtar śreṛhī and ऊँचाई = ūm̐cāī. If a reviewer edits a script field, update its transliteration by the same rule.

## Licensing (plan §4.5)

- Terms and notation are facts.
- Glosses are written in our own words.
- No sentence from a textbook or exam paper is in the repo.
- The KSEAB and CBSE PDFs were downloaded to a temporary folder only to read the terms, and aren't stored in Cognify.
- Sources are named in the file's `sources` map and per entry.

## How a speaker should review (Phase 7)

For each entry, in your language:
1. **Is it the word your textbook uses?** If KTBS or NCERT uses another, replace it and move ours to the alternatives.
2. **Would a student say it?** If the book word is formal and students say something else in class, add that as an alternative with a note.
3. **Is the gloss right**, and is the note true?
4. **Is the confidence right?** Raise it to high only if you've seen it in a current book or paper of that medium; name the book in the note.
5. **Is the transliteration right?** It follows the rule above.

When an entry is done, add yourself to the file's `reviewed_by` list (name, language, date). For each entry you've checked, set `needs_review: false` if both languages are reviewed. Otherwise add `reviewed: {kannada: <name>}` and leave `needs_review: true`.

Start with the hub terms the pilot topics need (partial fractions, integration by parts, linear equations, fractions; plan §10), then the false friends and multi-meaning words above.

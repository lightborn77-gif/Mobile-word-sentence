# word&sentence

A vocabulary and sentence trainer that runs entirely in your browser. No account, no server, no ads. Your lists and study records stay on your own device.

한국어 설명서: [사용설명서_KO.md](사용설명서_KO.md)

**Open the app:** https://lightborn77-gif.github.io/Mobile-word-sentence/

<p align="center">
  <img src="screenshots/2-chinese.png" width="30%" alt="Flashcard" />
  <img src="screenshots/3-quiz.png" width="30%" alt="Quiz" />
  <img src="screenshots/4-dialog.png" width="30%" alt="Dialog" />
</p>

## Start in one minute

1. Open the link above in Chrome, Edge or Safari (Chrome 105+ / Safari 15.4+). On a phone, use "Add to Home screen" to keep it like an app.
2. Download a list from the [samples](samples) folder, tap **Select File** and pick it.
3. Tap **▶** to flip through the cards, or choose **Quiz** at the top.

To keep your own copy, download [word-and-sentence.html](https://github.com/lightborn77-gif/Mobile-word-sentence/raw/main/word-and-sentence.html). It is the whole app in one file.

The interface starts in English unless your browser is set to Korean. To switch, tap **⋯** and then **🌐**.

## What it does

- **Flashcard**: timed flash cards with text-to-speech, examples, and a word-first or meaning-first reveal
- **Quiz**: multiple choice, typed answers, or true/false, with a report at the end
- **SRS**: spaced repetition based on your quiz answers (turn it on in the SRS settings)
- **Dialog**: role-play a two-person conversation and practice shadowing
- **Reading/Writing**: see one language, recall or type the other
- **Pronunciation helpers**: IPA for English words, pinyin for Chinese, character info for Japanese kanji and Chinese hanzi
- **Search, filters, statistics, themes, dark mode, printing, and vocabulary import from PDF**
- **Backup and restore** to a single file

Study languages: English, Japanese, Chinese, Spanish, French, German, Italian, Portuguese, Russian, Korean and more. Voices come from your device, so quality varies. English, Japanese and Chinese have been used the most; the others are lightly tested.

## Making your own lists

Use plain text files (UTF-8). Put the same number in front of every line that belongs to one entry.

**Words or sentences**

```
1. borrow
1. to take something and give it back later

2. quiet
2. with little noise
```

The third line is for related words and the fourth for an example. Use `.` to leave the third line empty, and `>` between an example and its translation:

```
1. 朋友
1. friend
1. .
1. 他是我的朋友。>He is my friend.
```

**Dialogs**

```
A: Hi, is this seat taken?
(translation)
B: No, go ahead.
(translation)
```

Files without numbers also work: the app asks how many lines make one entry.

Spanish, French and other Latin-alphabet lists are read as English at first. Choose the study language in the voice settings.

## Keyboard

| Key | Action |
|---|---|
| Space | Play / pause |
| ← → | Previous / next card |
| 1–4 | Choose a quiz answer |

## Your data

Everything is stored in this browser (IndexedDB). Clearing site data deletes it, so use **⚙️ → Back Up Everything** now and then.

The app has no server of its own. It goes online only to load web fonts (Google Fonts) and the PDF reader (cdnjs, jsDelivr), or when you open a dictionary or search link.

## Known limits

- Pinyin and IPA are generated automatically. Dotted underlines mark pinyin worth checking; other readings can be wrong too.
- Wrong answers in quizzes are matched by part of speech best when meanings are in Korean.
- Some dictionary links go to Naver, a Korean site.

## Building

`index.html` is the source version and needs a web server. `node tools/build-single-file.js` combines it into one HTML file.

## Licenses

Bundled dictionary data has its own licenses. See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). The sample files were written for this project and are free to use.

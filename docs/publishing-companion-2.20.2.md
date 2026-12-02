# AgenticThat Companion 2.20.2

This is a QA prerelease. Windows and macOS QA downloads may be unsigned; macOS
may not be notarized.

## AI pictures from Gemini are read

Gemini made the picture, but the Companion couldn't take it from Gemini's page
("The picture couldn't be read from the page"): Gemini shows pictures through
links that can't be fetched again. The Companion now draws the shown picture at
its full size to read it, and as a last resort photographs it on the page.

Includes 2.20.1: the AI picture request clearly asks for a new image, and a
text reply instead of a picture stops within about 30 seconds with the app's
words on the card.

# Development Log: Four Technical Problems and Their Fixes

## 1. OTP Was Stored but Verification Failed

### Problem

The OTP was present in the database, but verification returned a
`500 Internal Server Error`.

### What I checked

-   Whether the OTP was coming correctly in the request.
-   Whether the database field name was correct.
-   Whether the MongoDB query was returning the required field.

### What fixed it

The database query was not fetching the `otpHash` field. I added
`otpHash` to the selected fields and checked that the hash existed
before comparing it.


------------------------------------------------------------------------

## 2. Both Editors Showed Different Text Even Though Their Character Counts Were the Same

### Problem

In the interview platform, the interviewer and candidate sometimes saw
different text in their Monaco editors, even though both showed 175
characters.

The issue was related to how different operating systems represent new
lines.

### What I checked

-   Compared the text in both Monaco editors.
-   Checked the Yjs document on both sides.
-   Checked the document on the server after editing stopped.
-   Tested the issue using a Windows browser.

### What fixed it

Windows commonly uses `CRLF` (`\r\n`) for new lines, while Linux
commonly uses `LF` (`\n`).

`CRLF` uses two characters, while `LF` uses one. This difference could
cause text positions (offsets) to become inconsistent during
synchronization.

I configured Monaco to use `LF` before connecting it to Yjs.

### AI-related issue

An AI-generated debugging snippet referred to the editor variable before
the editor had been created. TypeScript caught the error. I moved the
temporary debugging code below the editor initialization.

------------------------------------------------------------------------

## 3. Editors Stopped Synchronizing When Many Changes Happened Quickly

### Problem

When many edits happened in a short time, some updates were blocked by
rate limiting.

Later updates depended on earlier Yjs updates that had not been
received. As a result, the editors and server could end up with
different document contents.

### What I checked

-   Compared the document on the sender's side, the other user's side,
    and the server.
-   Checked how the client handled update acknowledgements.
-   Traced what happened when an update was rate-limited.

### What fixed it

The synchronization ((action === "sync")) process was changed so that:

-   Only one update is sent at a time.
-   New changes are combined while the current update is waiting.
-   If an update is temporarily rate-limited, the same update is retried
    first.

This helped the sender, the other editor, and the server stay
synchronized.

------------------------------------------------------------------------

## 4. Ending an Interview While a Database Update Might Still Be Running

### Problem

When an interviewer ended an interview, the database update could take
longer than expected.

The application might not know whether the interview had ended
successfully or whether the database operation was still running.

If the editor was unlocked too early, users might be able to make
changes even though the interview was supposed to have ended.

### What I checked

I tested three situations:

-   The database did not return a clear result.
-   The database definitely rejected the update.
-   The database saved the update but responded late.

### What fixed it

When the result of the ending operation is unclear, the editor stays
locked (setEnding(io, id, "saving")) until the application checks the actual interview status or
safely retries the operation.

If the database definitely rejects the update, editing can be enabled
again only if the interview timer still allows it.

------------------------------------------------------------------------


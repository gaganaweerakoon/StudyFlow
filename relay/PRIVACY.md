# StudyFlow Offline privacy policy for the ChatGPT connection

**Last updated December 19, 2026** · [StudyFlow project](https://github.com/gaganaweerakoon/StudyFlow) · [Contact the maintainers](https://github.com/gaganaweerakoon/StudyFlow/issues)

This policy covers the optional ChatGPT connection operated by the [StudyFlow maintainer](https://github.com/gaganaweerakoon). You can study offline without installing the add-on. With it disabled, StudyFlow makes no requests to the ChatGPT relay. Other features you choose to use, such as software updates, are separate.

## What you share

After you pair, ChatGPT can request information while your linked PC is running StudyFlow, including when it is minimized. Review your subject and task names before connecting. Names and titles can identify people or reveal private details. Keep passwords, access codes, payment details, government identifiers, medical information and other sensitive information out of study labels and note requests.

| What you ask for | What can pass between ChatGPT and StudyFlow | Why |
|---|---|---|
| Overview | Active subject names, next exam dates, total and completed topic counts | Summarize progress |
| Tasks | Subject, open task title, due date and priority | Show outstanding work |
| Agenda | Requested date, subject, study block title, start time, duration and status | Show the day's schedule |
| Focus | Requested dates and subjects, recorded minutes per subject | Calculate study totals |
| Create a note | Subject, new title and plain text from ChatGPT, followed by save, duplicate or error status | Save the requested new note and prevent duplicates |

Read results can also include your local date, time zone and whether results were shortened. Each read returns at most 100 rows. The connection does not expose existing note bodies, files, PDFs, task descriptions, chat history on your PC or a copy of your database. It cannot edit or delete existing notes.

**Your PC starts in read-only mode.** To save new notes, you must also select the note option before pairing and grant the matching permission in ChatGPT. The PC receives the requested new text. Check Notes before retrying a save that timed out.

## Who handles the data

- **Your Windows PC** stores your study workspace, notes and save receipts. It selects the fields needed for a request.
- **StudyFlow's relay on Cloudflare** routes requests and responses, manages pairing and checks authorization. The connection is encrypted in transit. The relay can see the requested data while processing it. StudyFlow does not use this connection for advertising, sale of data, profiling or model training.
- **Cloudflare** processes network and security information such as IP addresses, timestamps and request headers to deliver and protect the service. The relay has application observability disabled. Infrastructure processing is described in [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/).
- **ChatGPT, provided by OpenAI**, receives the results and may include them in conversations. Text you give ChatGPT may be sent as tool arguments. ChatGPT's own storage, use of data and deletion controls are governed by [OpenAI's privacy policy](https://openai.com/policies/privacy-policy/) and your account settings.

## How long information stays

| Information | Retention |
|---|---|
| Desktop tool requests, new note text and results at the relay | Processed in memory for the request. The desktop response wait times out after 13 seconds. The relay does not archive desktop study content or queue requests while the PC is offline. |
| Local study records and notes | Until removed from the workspace. A save receipt with a content fingerprint can remain after note deletion to prevent accidental recreation. Exports and backups remain until you remove them separately. |
| Downloaded add-on and device credential | Cached locally and held in Windows Credential Manager respectively until removed, cleared or replaced. |
| Pairing and sign-in | A pairing code is single-use and valid for five minutes. A browser cookie binds the consent request for up to ten minutes. |
| OAuth authorization | The relay stores client, permission, grant and token records in Cloudflare storage. Access tokens normally last one hour. Renewal can continue while authorized, with a one-year inactivity limit. Revocation can end access sooner. |
| Technical records | Client registrations, pseudonymous device identifiers and device status, including revocation markers, have no scheduled deletion date. These records can persist after disconnect. They do not contain a copy of your study workspace. |

If you use the **reviewer demo** when available, it uses sample records in a separate session. Only enter invented information. Demo notes are isolated from Windows workspaces. Each demo login starts fresh and the relay schedules that session's demo notes for deletion after 24 hours. The authorization and technical records described above are separate.

## Your choices

1. Leave the add-on uninstalled or keep note creation disabled. To change permissions, disconnect and pair again with the desired option.
2. While online, choose **Settings → Pip → ChatGPT → Disconnect & remove** in StudyFlow. This removes the cached add-on and the local credential and requests revocation. An offline PC cannot notify the relay. Also disconnect StudyFlow Offline in ChatGPT's plugin settings to end the account connection.
3. Manage saved notes in StudyFlow and remove any backup copies you no longer need. Disconnecting leaves existing notes and conversations intact. Manage or delete ChatGPT conversations separately in ChatGPT.
4. For help, access, correction or deletion requests about relay records, [contact the StudyFlow maintainers](https://github.com/gaganaweerakoon/StudyFlow/issues). GitHub issues are public. Request a private follow-up without including study data, personal contact details, screenshots, pairing codes, credentials or tokens. The maintainers may need to verify control of the connection and may be unable to identify a disconnected device from a name alone.

This integration is for general study use and is not directed to children under 13. Use ChatGPT only if you meet its age and permission requirements. This page will show the revision date when the policy changes.

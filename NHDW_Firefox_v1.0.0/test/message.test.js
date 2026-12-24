// Popup error-state HTML: a downloadError without a retryable gallery must
// still leave a Go Back button so the panel is never a dead-end (item 29).

const assert = require('assert');
const { message } = require('../build/test/preview/message.js');

describe('message.downloadError', () => {
    it('always renders Go Back, and Retry only when retryable', () => {
        const deadEnd = message.downloadError('Unable to start the offscreen download document.');
        assert.ok(/id="buttonBack"/.test(deadEnd), 'non-retryable error must still offer Go Back, got ' + deadEnd);
        assert.ok(!/id="buttonRetryFailed"/.test(deadEnd), 'non-retryable error must not offer Retry');
        assert.ok(/Unable to start the offscreen download document/.test(deadEnd));

        const named = message.downloadError('Failed to download original image (x).', 'Some Title', false);
        assert.ok(/id="buttonBack"/.test(named), 'named but non-retryable error must still offer Go Back');
        assert.ok(!/id="buttonRetryFailed"/.test(named));
        assert.ok(/Some Title/.test(named));

        const retryable = message.downloadError('Failed to download original image (x).', 'Some Title', true);
        assert.ok(/id="buttonRetryFailed"/.test(retryable), 'retryable error must offer Retry');
        assert.ok(/id="buttonBack"/.test(retryable), 'retryable error must still offer Go Back');
    });

    // An Error instance (or a structured-cloned object) crossing a message
    // channel must render as its message alone: String(new Error('x')) is
    // "Error: x" and String({}) is "[object Object]" - the report shape 3.6.1
    // removed from every other user-facing path.
    it('renders object-shaped errors as their message, never [object Object]', () => {
        const fromError = message.downloadError(new Error('worker restarted'));
        assert.ok(/worker restarted/.test(fromError), 'the message must survive, got ' + fromError);
        assert.ok(!/Error:/.test(fromError), 'no "Error: " prefix, got ' + fromError);

        const fromObject = message.downloadError({ message: 'channel closed' });
        assert.ok(/channel closed/.test(fromObject), 'an object message must survive, got ' + fromObject);

        // A shapeless object has no message to extract, so it still
        // stringifies - documented behaviour, asserted so a future change to
        // errorMessage() shows up here instead of in a user's popup.
        const shapeless = message.downloadError({});
        assert.ok(/\[object Object\]/.test(shapeless),
            'a shapeless object stringifies by design, got ' + shapeless);
    });
});

// ---- item 43: the panel's bookmark toggles ---------------------------------
// The Queue preview row and every similar-gallery row carry a toggle whose
// markup is built here, as a pure string. The one structural rule that matters
// is asserted below: the button sits OUTSIDE the row's <label>, so clicking
// Bookmark cannot also toggle that gallery's download checkbox.
describe('message.bookmarkButtonHtml (item 43)', () => {
    const { bookmarkButtonHtml, similarList } = message;

    it('renders an explicit input[type=button], never a submit button', () => {
        const off = bookmarkButtonHtml('buttonBookmark', '', false);
        assert.ok(/<input type="button"/.test(off), off);
        assert.ok(/ id="buttonBookmark"/.test(off), off);
        assert.ok(/class="nhdwBookmarkToggle"/.test(off), off);
        assert.ok(!/nhdwBookmarkOn/.test(off), 'the off state must not carry the on class');
        assert.ok(/value="Bookmark"/.test(off), off);
    });

    it('paints the on state from the shared presentation', () => {
        const on = bookmarkButtonHtml('buttonBookmark', '', true);
        assert.ok(/class="nhdwBookmarkToggle nhdwBookmarkOn"/.test(on), on);
        assert.ok(/value="Bookmarked"/.test(on), on);
        // The tooltip says what the NEXT click does in both states, so the
        // button never reads as a one-way action.
        assert.ok(/title="On the bookmark queue - click to take it off again/.test(on), on);
    });

    it('omits the id and carries data-id for the re-rendered similar rows', () => {
        const row = bookmarkButtonHtml('', 'similarBookmark', false, '123456');
        assert.ok(!/ id="/.test(row), 'the similar rows are wired by class, not id: ' + row);
        assert.ok(/class="nhdwBookmarkToggle similarBookmark"/.test(row), row);
        assert.ok(/ data-id="123456"/.test(row), row);
    });

    it('keeps every similar row\'s button outside its label', () => {
        const html = similarList([
            { id: '1', title: 'One', pages: 20 },
            { id: '2', title: 'Two', pages: 0 }
        ]);
        const rows = html.split('<div class="similarRow">').slice(1);
        assert.strictEqual(rows.length, 2);
        for (const row of rows) {
            const labelEnd = row.indexOf('</label>');
            const buttonAt = row.indexOf('nhdwBookmarkToggle');
            assert.ok(labelEnd !== -1, 'each row has a label: ' + row);
            assert.ok(buttonAt > labelEnd,
                'the bookmark button must come AFTER </label> or the row click would also tick the checkbox: ' + row);
        }
        assert.ok(/class="similarItem" data-id="1" checked/.test(html), html);
        assert.ok(/<small>\(20p\)<\/small>/.test(html), 'a known page count is shown: ' + html);
        assert.ok(html.indexOf('(0p)') === -1, 'an unknown page count adds no noise: ' + html);
        assert.ok(/id="buttonSimilarAll"/.test(html) && /id="buttonSimilarNone"/.test(html) && /id="buttonSimilar"/.test(html), html);
    });

    it('is the markup downloadInfo embeds beside Download', () => {
        const info = message.downloadInfo('Some Title', 12, 'cbz', 'zip', 'already here', true);
        assert.ok(/id="buttonBookmark"/.test(info), 'a preview row carries the toggle: ' + info);
        assert.ok(/nhdwBookmarkOn/.test(info), 'the row was already bookmarked, so it opens in the on state');
        assert.ok(/value="Bookmarked"/.test(info), info);
    });

    it('carries the smart Save offline control beside Bookmark (item 62)', () => {
        const info = message.downloadInfo('Some Title', 12, 'cbz', 'zip', '', false);
        assert.ok(/id="buttonSaveOffline"/.test(info),
            'the preview row carries the smart download control: ' + info);
        assert.ok(/value="Save offline"/.test(info),
            'the smart control is labelled "Save offline" (never the site\'s Download wording): ' + info);
        // The label must not collide with the Download form button or the
        // site's own Download wording (DOWNLOAD_TEXT_RE starts with "download").
        assert.ok(!/^download/i.test('Save offline'), 'label stays distinct from Download');
        const smartAt = info.indexOf('id="buttonSaveOffline"');
        const bookmarkAt = info.indexOf('id="buttonBookmark"');
        assert.ok(smartAt !== -1 && bookmarkAt !== -1 && Math.abs(smartAt - bookmarkAt) < 400,
            'the smart control sits beside the Bookmark toggle in the same row: ' + info);
        assert.ok(/Alt/i.test(info) || /alt/i.test((info.match(/title="[^"]*"/g) || []).join(' ')),
            'the smart control documents its secondary (Alt) affordance: ' + info);
    });
});

// ---- escaping contract (review fix) ----------------------------------------
// The message helpers build HTML strings for privileged extension pages, so
// every helper must escape RAW caller text itself. Titles from third-party
// sites and failed-gallery records from storage are untrusted input: a
// hostile title must render as text, never as markup. Callers pass raw text
// (the old pre-escaped-titles contract let one missed caller inject HTML).
describe('message helpers escape untrusted text', () => {
    const { escapeHtml } = require('../build/test/utils/utils.js');
    const evil = '<img src=x onerror="alert(1)">';

    it('escapeHtml also escapes the single quote', () => {
        assert.strictEqual(escapeHtml('<a href="x">\'&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    });

    it('downloadProgress escapes status, gallery name and retry text', () => {
        const html = message.downloadProgress('<b>Downloading</b>', evil, 50, '<i>retry</i>');
        assert.ok(html.includes('&lt;b&gt;Downloading&lt;/b&gt;'), html);
        assert.ok(html.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'), html);
        assert.ok(html.includes('Retrying (&lt;i&gt;retry&lt;/i&gt;)'), html);
        assert.ok(!html.includes('<img src=x'), html);
    });

    it('batchProgress escapes stage and gallery name', () => {
        const html = message.batchProgress(1, 2, '<svg onload=alert(1)>', '<b>Downloading</b>');
        assert.ok(html.includes('&lt;svg onload=alert(1)&gt;'), html);
        assert.ok(html.includes('&lt;b&gt;Downloading&lt;/b&gt;'), html);
        assert.ok(!html.includes('<svg'), html);
    });

    it('errorDownload and errorOther escape their text', () => {
        const a = message.errorDownload('<script>alert(1)</script>');
        assert.ok(a.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), a);
        assert.ok(!a.includes('<script>alert'), a);
        const b = message.errorOther(500, '<b>oops</b>');
        assert.ok(b.includes('&lt;b&gt;oops&lt;/b&gt;'), b);
        assert.ok(!b.includes('<b>oops</b>'), b);
    });

    it('similarList escapes ids (attributes) and titles', () => {
        const html = message.similarList([{ id: '1" onmouseover="alert(1)', title: evil, pages: 3 }]);
        assert.ok(html.includes('data-id="1&quot; onmouseover=&quot;alert(1)"'), html);
        assert.ok(!/data-id="1" onmouseover=/.test(html), html);
        assert.ok(!html.includes('<img src=x'), html);
    });

    it('seriesList escapes raw titles and notes', () => {
        const html = message.seriesList(
            [{ id: '9', title: evil, pages: 1, done: false, current: false, note: '<b>n</b>' }],
            ['<b>w</b>']);
        assert.ok(!html.includes('<img src=x'), html);
        assert.ok(html.includes('&lt;b&gt;n&lt;/b&gt;'), html);
        assert.ok(html.includes('&lt;b&gt;w&lt;/b&gt;'), html);
    });

    it('downloadInfo escapes title and the already-downloaded note', () => {
        const html = message.downloadInfo(evil, 4, '.zip', 'zip', 'saved <b>name</b>.zip', false);
        assert.ok(html.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'), html);
        assert.ok(html.includes('saved &lt;b&gt;name&lt;/b&gt;.zip'), html);
        assert.ok(!html.includes('<img src=x'), html);
    });

    it('similarError, cdnNotice and bookmarkButtonHtml escape their inputs', () => {
        const err = message.similarError(evil);
        assert.ok(err.includes('&lt;img') && !err.includes('<img src=x'), err);
        const cdn = message.cdnNotice(['https://<evil>.nhentai.net/']);
        assert.ok(cdn.includes('&lt;evil&gt;.nhentai.net'), cdn);
        assert.ok(!cdn.includes('<evil>'), cdn);
        const btn = message.bookmarkButtonHtml('x" onclick="alert(1)', 'c" onclick="alert(2)', false, '9" autofocus="');
        assert.ok(btn.includes('id="x&quot; onclick=&quot;alert(1)"'), btn);
        assert.ok(btn.includes('data-id="9&quot; autofocus=&quot;"'), btn);
        assert.ok(!btn.includes('onclick="alert'), btn);
    });

    it('listDownloadOptions escapes the master folder name', () => {
        const html = message.listDownloadOptions({
            format: 'zip', outputMode: 'separate', masterFolder: true,
            masterFolderName: '<i>X</i>', storedTemplate: '', template: '',
            singleTemplate: '', replaceSpaces: true, pdfMergeWarnDismissed: false,
            verifyDownloadedFiles: true, batchNameDate: true
        });
        assert.ok(html.includes('Downloads/&lt;i&gt;X&lt;/i&gt;/ folder'), html);
        assert.ok(!html.includes('<i>X</i>'), html);
    });

    it('hostGrantNotice escapes API-reported hosts (Firefox-only notice)', () => {
        const html = message.hostGrantNotice(['https://<evil>.example.net/']);
        assert.ok(html.includes('&lt;evil&gt;.example.net'), html);
        assert.ok(!html.includes('<evil>'), html);
    });

    it('downloadError keeps escaping named galleries (regression guard)', () => {
        const html = message.downloadError('boom <b>x</b>', evil, false);
        assert.ok(!html.includes('<img src=x'), html);
        assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'), html);
    });
});

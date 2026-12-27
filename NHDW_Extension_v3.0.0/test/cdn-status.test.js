// getCdnStatus() must report the image servers jobs will actually use (the
// permission-filtered list, as ensureImageServers does), while missingOrigins
// still lists every unpermitted origin so the popup can offer a Grant button.
// Chrome permissions are stubbed on the global; no network, no browser.

const assert = require('assert');
const { getCdnStatus } = require('../build/test/background/cdnConfigService.js');
const { DEFAULT_IMAGE_SERVERS } = require('../build/test/sources/cdnConfig.js');

function stubPermissions(deniedOrigins) {
    global.chrome = {
        permissions: {
            contains(query, callback) {
                // imageServerOrigins() yields "https://host/*" patterns.
                const origin = query.origins[0].replace(/\/\*$/, '');
                callback(!deniedOrigins.includes(origin));
            }
        }
    };
}

describe('getCdnStatus', () => {
    afterEach(() => { delete global.chrome; });

    it('omits an unpermitted server from imageServers but reports it in missingOrigins', async () => {
        const denied = new URL(DEFAULT_IMAGE_SERVERS[0]).origin;
        stubPermissions([denied]);
        const status = await getCdnStatus();
        assert.ok(!status.imageServers.includes(DEFAULT_IMAGE_SERVERS[0]));
        assert.ok(status.imageServers.length > 0);
        // missingOrigins holds permission patterns (what permissions.request takes).
        assert.ok(status.missingOrigins.includes(denied + '/*'));
    });

    it('lists every server and no missing origins when all are permitted', async () => {
        stubPermissions([]);
        const status = await getCdnStatus();
        assert.deepStrictEqual(status.imageServers, DEFAULT_IMAGE_SERVERS);
        assert.deepStrictEqual(status.missingOrigins, []);
    });
});

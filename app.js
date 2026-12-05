const GUEST_STORAGE_KEY = 'weddingGuestsV2';
const GUEST_SYNC_QUEUE_KEY = 'weddingGuestSyncQueueV1';
const CLOUD_SESSION_KEY = 'weddingSupabaseSessionV1';
const CLOUD_OWNER_KEY = 'weddingSupabaseOwnerV1';
const CLOUD_LAST_SYNC_KEY = 'weddingSupabaseLastSyncV1';
const SUPABASE_CONFIG = window.SUPABASE_CONFIG;
let guests = JSON.parse(localStorage.getItem(GUEST_STORAGE_KEY) || '[]');
let syncQueue = JSON.parse(localStorage.getItem(GUEST_SYNC_QUEUE_KEY) || '[]');
let cloudSession = JSON.parse(localStorage.getItem(CLOUD_SESSION_KEY) || 'null');
let syncInProgress = false;
let syncRequestedAgain = false;
    let guestDisplayWindow = null;
    let guestDisplayResetTimer = null;
    let editingGuestId = null;
    const editPinStorageKey = 'weddingGuestEditPinV1';

    function createSyncId() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
            return window.crypto.randomUUID();
        }

        if (!window.crypto || !window.crypto.getRandomValues) {
            throw new Error('Browser មិនអាចបង្កើតលេខសម្គាល់សុវត្ថិភាពសម្រាប់ Cloud បានទេ។');
        }
        const bytes = window.crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }

    function persistGuestData() {
        localStorage.setItem(GUEST_SYNC_QUEUE_KEY, JSON.stringify(syncQueue));
        localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(guests));
        updateCloudSyncDetails();
    }

    function enqueueGuestUpsert(guest, isLegacyImport) {
        syncQueue = syncQueue.filter(operation => operation.syncId !== guest.syncId);
        syncQueue.push({
            type: 'upsert',
            syncId: guest.syncId,
            guest: { ...guest },
            legacyImport: Boolean(isLegacyImport)
        });
    }

    function enqueueGuestDelete(syncId) {
        syncQueue = syncQueue.filter(operation => operation.syncId !== syncId);
        syncQueue.push({ type: 'delete', syncId });
    }

    let hasLegacyGuests = false;
    guests.forEach(guest => {
        if (!guest.syncId) {
            guest.syncId = createSyncId();
            enqueueGuestUpsert(guest, true);
            hasLegacyGuests = true;
        }
    });
    if (hasLegacyGuests) {
        persistGuestData();
    }

    function setCloudSyncStatus(message, state) {
        const status = document.getElementById('cloudSyncStatus');
        status.textContent = message;
        if (state) {
            status.dataset.state = state;
        } else {
            delete status.dataset.state;
        }
        updateCloudSyncDetails();
    }

    function updateCloudSyncDetails() {
        const details = document.getElementById('cloudSyncDetails');
        if (!details) {
            return;
        }
        const pendingCount = syncQueue.length;
        const lastSync = localStorage.getItem(CLOUD_LAST_SYNC_KEY);
        const lastSyncText = lastSync
            ? `សមកាលកម្មចុងក្រោយ៖ ${new Date(lastSync).toLocaleString('km-KH')}`
            : 'មិនទាន់មានប្រវត្តិសមកាលកម្ម';
        details.textContent = `កំពុងរង់ចាំ ${pendingCount} សកម្មភាព — ${lastSyncText}`;
    }

    async function readResponseBody(response) {
        const text = await response.text();
        if (!text) {
            return {};
        }
        try {
            return JSON.parse(text);
        } catch (error) {
            throw new Error('Supabase បានផ្ញើចម្លើយដែលអានមិនបាន។');
        }
    }

    function getResponseError(body, status) {
        return body.msg || body.message || body.error_description || body.error || `HTTP ${status}`;
    }

    async function authRequest(path, payload, accessToken) {
        if (!SUPABASE_CONFIG || !SUPABASE_CONFIG.url || !SUPABASE_CONFIG.publishableKey) {
            throw new Error('មិនទាន់កំណត់ Supabase URL និង Publishable Key ទេ។');
        }
        const headers = {
            apikey: SUPABASE_CONFIG.publishableKey,
            'Content-Type': 'application/json'
        };
        if (accessToken) {
            headers.Authorization = `Bearer ${accessToken}`;
        }
        const response = await fetch(`${SUPABASE_CONFIG.url}/auth/v1${path}`, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload)
        });
        const body = await readResponseBody(response);
        if (!response.ok) {
            throw new Error(getResponseError(body, response.status));
        }
        return body;
    }

    function saveCloudSession(session) {
        const reportedExpiry = Number(session.expires_at);
        cloudSession = {
            ...session,
            expires_at: reportedExpiry
                ? (reportedExpiry < 1000000000000 ? reportedExpiry * 1000 : reportedExpiry)
                : Date.now() + (session.expires_in || 3600) * 1000
        };
        localStorage.setItem(CLOUD_SESSION_KEY, JSON.stringify(cloudSession));
        updateCloudAccountUI();
    }

    function clearCloudSession() {
        cloudSession = null;
        localStorage.removeItem(CLOUD_SESSION_KEY);
        updateCloudAccountUI();
    }

    async function refreshCloudSession() {
        if (!cloudSession || !cloudSession.refresh_token) {
            clearCloudSession();
            throw new Error('សម័យចូលគណនីផុតកំណត់។ សូមចូលគណនីម្ដងទៀត។');
        }
        const refreshed = await authRequest('/token?grant_type=refresh_token', {
            refresh_token: cloudSession.refresh_token
        });
        saveCloudSession(refreshed);
    }

    async function getCloudAccessToken(forceRefresh) {
        if (!cloudSession || !cloudSession.access_token) {
            throw new Error('សូមចូលគណនី Supabase ជាមុនសិន។');
        }
        if (forceRefresh || cloudSession.expires_at <= Date.now() + 30000) {
            await refreshCloudSession();
        }
        return cloudSession.access_token;
    }

    async function cloudRequest(path, options, retryAfterUnauthorized) {
        const requestOptions = options || {};
        const accessToken = await getCloudAccessToken(false);
        const headers = {
            apikey: SUPABASE_CONFIG.publishableKey,
            Authorization: `Bearer ${accessToken}`,
            ...(requestOptions.body ? { 'Content-Type': 'application/json' } : {}),
            ...(requestOptions.prefer ? { Prefer: requestOptions.prefer } : {})
        };
        const response = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/${path}`, {
            method: requestOptions.method || 'GET',
            headers,
            body: requestOptions.body ? JSON.stringify(requestOptions.body) : undefined
        });
        if (response.status === 401 && retryAfterUnauthorized !== false) {
            await getCloudAccessToken(true);
            return cloudRequest(path, requestOptions, false);
        }
        const body = await readResponseBody(response);
        if (!response.ok) {
            throw new Error(getResponseError(body, response.status));
        }
        return body;
    }

    function updateCloudAccountUI() {
        const signedIn = Boolean(cloudSession && cloudSession.user);
        document.getElementById('cloudSignedOut').hidden = signedIn;
        document.getElementById('cloudSignedIn').hidden = !signedIn;
        document.getElementById('cloudAccount').textContent = signedIn
            ? `បានចូលជា ${cloudSession.user.email || cloudSession.user.id}`
            : '';
    }

    function assertCloudOwner() {
        const ownerId = cloudSession && cloudSession.user && cloudSession.user.id;
        if (!ownerId) {
            throw new Error('សម័យចូលគណនីមិនមានព័ត៌មានអ្នកប្រើទេ។ សូមចូលគណនីម្ដងទៀត។');
        }
        const linkedOwner = localStorage.getItem(CLOUD_OWNER_KEY);
        if (linkedOwner && linkedOwner !== ownerId) {
            throw new Error('ឧបករណ៍នេះបានភ្ជាប់ទៅគណនី Supabase ផ្សេងរួចហើយ ដើម្បីការពារការលាយទិន្នន័យ។');
        }
        if (!linkedOwner) {
            localStorage.setItem(CLOUD_OWNER_KEY, ownerId);
        }
        return ownerId;
    }

    function toCloudGuest(guest, ownerId) {
        return {
            id: guest.syncId,
            owner_id: ownerId,
            name: guest.name,
            amount: Number(guest.amount),
            currency: guest.currency === 'KHR' ? 'KHR' : 'USD',
            payment_type: guest.paymentType,
            address: guest.address || ''
        };
    }

    function fromCloudGuest(row) {
        return {
            syncId: row.id,
            id: String(row.guest_number).padStart(5, '0'),
            name: row.name,
            amount: String(row.amount),
            currency: row.currency,
            paymentType: row.payment_type,
            address: row.address || ''
        };
    }

    async function loadCloudDeletedGuestIds() {
        const rows = await cloudRequest('guest_deletions?select=guest_id');
        if (!Array.isArray(rows)) {
            throw new Error('Supabase បានផ្ញើទម្រង់បញ្ជីការលុបទិន្នន័យមិនត្រឹមត្រូវ។');
        }
        return new Set(rows.map(row => row.guest_id));
    }

    async function loadCloudGuests() {
        const rows = await cloudRequest(
            'guests?select=id,guest_number,name,amount,currency,payment_type,address&deleted_at=is.null&order=guest_number.asc'
        );
        if (!Array.isArray(rows)) {
            throw new Error('Supabase បានផ្ញើទម្រង់បញ្ជីភ្ញៀវមិនត្រឹមត្រូវ។');
        }
        const deletedGuestIds = await loadCloudDeletedGuestIds();
        const syncedGuests = rows
            .filter(row => !deletedGuestIds.has(row.id))
            .map(fromCloudGuest);
        syncQueue = syncQueue.filter(operation => (
            operation.type !== 'upsert' || !deletedGuestIds.has(operation.syncId)
        ));
        syncQueue.forEach(operation => {
            const existingIndex = syncedGuests.findIndex(guest => guest.syncId === operation.syncId);
            if (operation.type === 'upsert') {
                if (existingIndex === -1) {
                    syncedGuests.push(operation.guest);
                } else {
                    syncedGuests[existingIndex] = operation.guest;
                }
            } else if (operation.type === 'delete' && existingIndex !== -1) {
                syncedGuests.splice(existingIndex, 1);
            }
        });
        guests = syncedGuests.filter(guest => !deletedGuestIds.has(guest.syncId));
        persistGuestData();
        updateUI();
    }

    async function syncPendingGuestChanges(ownerId) {
        while (syncQueue.length > 0) {
            const operation = syncQueue[0];
            if (operation.type === 'upsert') {
                const result = await cloudRequest('guests?on_conflict=id', {
                    method: 'POST',
                    body: toCloudGuest(operation.guest, ownerId),
                    prefer: 'resolution=merge-duplicates,return=representation'
                });
                if (!Array.isArray(result) || !result[0]) {
                    throw new Error('មិនបានទទួលលេខរៀងពី Supabase ក្រោយរក្សាទុកទេ។');
                }
                const syncedGuest = guests.find(guest => guest.syncId === operation.syncId);
                if (syncedGuest) {
                    syncedGuest.id = String(result[0].guest_number).padStart(5, '0');
                }
            } else if (operation.type === 'delete') {
                await cloudRequest('guest_deletions?on_conflict=guest_id', {
                    method: 'POST',
                    body: { guest_id: operation.syncId, owner_id: ownerId },
                    prefer: 'resolution=merge-duplicates,return=minimal'
                });
                await cloudRequest(`guests?id=eq.${encodeURIComponent(operation.syncId)}`, {
                    method: 'DELETE',
                    prefer: 'return=minimal'
                });
            } else {
                throw new Error('មានសកម្មភាពសមកាលកម្មដែលកម្មវិធីមិនស្គាល់។');
            }
            syncQueue = syncQueue.filter(queuedOperation => queuedOperation !== operation);
            persistGuestData();
        }
    }

    async function syncWithSupabase() {
        if (!cloudSession || !navigator.onLine) {
            if (!cloudSession) {
                setCloudSyncStatus('ទិន្នន័យរក្សាទុកក្នុងឧបករណ៍ — ចូលគណនីដើម្បីសមកាលកម្ម។');
            } else {
                setCloudSyncStatus('គ្មានអ៊ីនធឺណិត — ទិន្នន័យថ្មីរង់ចាំសមកាលកម្ម។');
            }
            return;
        }
        if (syncInProgress) {
            syncRequestedAgain = true;
            return;
        }

        syncInProgress = true;
        document.getElementById('syncNowButton').disabled = true;
        setCloudSyncStatus('កំពុងសមកាលកម្មទិន្នន័យ...', '');
        try {
            const ownerId = assertCloudOwner();
            const deletedGuestIds = await loadCloudDeletedGuestIds();
            const previousQueueLength = syncQueue.length;
            const previousGuestCount = guests.length;
            syncQueue = syncQueue.filter(operation => (
                operation.type !== 'upsert' || !deletedGuestIds.has(operation.syncId)
            ));
            guests = guests.filter(guest => !deletedGuestIds.has(guest.syncId));
            if (syncQueue.length !== previousQueueLength || guests.length !== previousGuestCount) {
                persistGuestData();
            }
            const remoteGuests = await cloudRequest(
                'guests?select=id,guest_number,deleted_at&order=guest_number.asc'
            );
            const legacyImports = syncQueue.filter(operation => operation.legacyImport);
            const activeRemoteCount = remoteGuests.filter(guest => !guest.deleted_at).length;
            if (activeRemoteCount > 0 && legacyImports.length > 0) {
                const shouldMerge = confirm(
                    `Supabase មានភ្ញៀវ ${activeRemoteCount} នាក់ ហើយឧបករណ៍នេះមានទិន្នន័យចាស់ ${legacyImports.length} នាក់។ បើបញ្ចូលបញ្ជីទាំងពីរ អាចមានឈ្មោះស្ទួន។ ចុច OK ដើម្បីបញ្ចូលបញ្ជីក្នុងឧបករណ៍នេះបន្ថែម ឬ Cancel ដើម្បីប្រើបញ្ជី Supabase ហើយរក្សាទុកច្បាប់ចម្លងទិន្នន័យចាស់ក្នុងឧបករណ៍។`
                );
                if (shouldMerge) {
                    syncQueue.forEach(operation => {
                        if (operation.legacyImport) {
                            operation.legacyImport = false;
                        }
                    });
                    persistGuestData();
                } else {
                    localStorage.setItem('weddingGuestsBeforeCloudSyncV1', JSON.stringify(
                        guests.filter(guest => legacyImports.some(operation => operation.syncId === guest.syncId))
                    ));
                    syncQueue = syncQueue.filter(operation => !operation.legacyImport);
                    persistGuestData();
                }
            }
            await syncPendingGuestChanges(ownerId);
            await loadCloudGuests();
            localStorage.setItem(CLOUD_LAST_SYNC_KEY, new Date().toISOString());
            setCloudSyncStatus(`បានសមកាលកម្មរួចរាល់ — ភ្ញៀវ ${guests.length} នាក់`, 'success');
        } catch (error) {
            console.error('Supabase sync failed:', error);
            setCloudSyncStatus(`សមកាលកម្មមិនទាន់បាន៖ ${error.message} ទិន្នន័យនៅតែក្នុងឧបករណ៍។`, 'error');
        } finally {
            syncInProgress = false;
            document.getElementById('syncNowButton').disabled = false;
            if (syncRequestedAgain) {
                syncRequestedAgain = false;
                syncWithSupabase();
            }
        }
    }

    async function signInToCloud(isSignUp) {
        const email = document.getElementById('cloudEmail').value.trim();
        const password = document.getElementById('cloudPassword').value;
        if (!email || !password) {
            setCloudSyncStatus('បញ្ចូលអ៊ីមែល និងពាក្យសម្ងាត់ជាមុនសិន។', 'error');
            return;
        }
        if (!navigator.onLine) {
            setCloudSyncStatus('ត្រូវការអ៊ីនធឺណិត ដើម្បីចូល ឬបង្កើតគណនី។', 'error');
            return;
        }

        document.getElementById('cloudSignIn').disabled = true;
        document.getElementById('cloudSignUp').disabled = true;
        setCloudSyncStatus(isSignUp ? 'កំពុងបង្កើតគណនី...' : 'កំពុងចូលគណនី...', '');
        try {
            const result = isSignUp
                ? await authRequest(
                    `/signup?redirect_to=${encodeURIComponent(new URL('./', window.location.href).href)}`,
                    { email, password }
                )
                : await authRequest('/token?grant_type=password', { email, password });
            if (!result.access_token) {
                setCloudSyncStatus('បានស្នើបង្កើតគណនី។ សូមពិនិត្យអ៊ីមែលដើម្បីបញ្ជាក់ រួចចូលគណនី។', 'success');
                return;
            }
            const previousSession = cloudSession;
            cloudSession = result;
            try {
                assertCloudOwner();
                saveCloudSession(result);
            } catch (error) {
                cloudSession = previousSession;
                throw error;
            }
            document.getElementById('cloudPassword').value = '';
            await syncWithSupabase();
        } catch (error) {
            console.error('Supabase authentication failed:', error);
            setCloudSyncStatus(`មិនអាចចូលគណនីបាន៖ ${error.message}`, 'error');
        } finally {
            document.getElementById('cloudSignIn').disabled = false;
            document.getElementById('cloudSignUp').disabled = false;
        }
    }

    async function signOutFromCloud() {
        if (cloudSession && cloudSession.access_token && navigator.onLine) {
            try {
                await authRequest('/logout', {}, cloudSession.access_token);
            } catch (error) {
                console.error('Supabase sign-out request failed:', error);
            }
        }
        clearCloudSession();
        setCloudSyncStatus('បានចាកចេញ — ទិន្នន័យក្នុងឧបករណ៍មិនត្រូវបានលុបទេ។', '');
    }

    function setDisplayStatus(message) {
        document.getElementById('displayStatus').textContent = message;
    }

    function openGuestDisplay() {
        const displayWindow = window.open('', 'weddingGuestDisplay', 'popup,width=1000,height=720');
        if (!displayWindow) {
            setDisplayStatus('បង្អួចត្រូវបានរារាំង — អនុញ្ញាត pop-up រួចសាកម្ដងទៀត');
            alert('កម្មវិធីរុករកបានរារាំងបង្អួចអេក្រង់ភ្ញៀវ។ សូមអនុញ្ញាត Pop-ups សម្រាប់ឯកសារនេះ រួចចុចបើកម្ដងទៀត។');
            return;
        }

        const appScript = document.querySelector('script[src]');
        const guestStylesheetUrl = new URL('guest-display.css', appScript.src).href;
        window.clearTimeout(guestDisplayResetTimer);
        guestDisplayResetTimer = null;
        guestDisplayWindow = displayWindow;
        guestDisplayWindow.opener = null;
        const displayDocument = guestDisplayWindow.document;
        displayDocument.open();
        displayDocument.write(`<!DOCTYPE html>
            <html lang="km">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>ស្វាគមន៍ពិធីមង្គលការ</title>
                <link rel="stylesheet" href="${guestStylesheetUrl}">
            </head>
            <body>
                <main>
                    <div class="mark" aria-hidden="true">✦</div>
                    <h1>សូមស្វាគមន៍មកកាន់ពិធីមង្គលការ</h1>
                    <p class="intro" id="waitingMessage">សូមអរគុណដែលបានអញ្ជើញមកចូលរួមថ្ងៃដ៏ពិសេសនេះ</p>
                    <section class="receipt" id="guestReceipt" hidden aria-live="polite">
                        <p class="receipt-status" id="receiptStatus"></p>
                        <div id="guestDetails">
                            <p class="guest-name" id="receiptName"></p>
                            <div class="gift">
                                <p class="gift-label">ចំនួនចំណងដៃ</p>
                                <p class="gift-amount" id="receiptAmount"></p>
                                <p class="currency" id="receiptCurrency"></p>
                            </div>
                            <div class="address">
                                <span class="address-label">ទីតាំង / អាសយដ្ឋាន</span>
                                <p class="address-value" id="receiptAddress"></p>
                            </div>
                        </div>
                        <p class="guest-thanks" id="receiptThanks" hidden>សូមអរគុណដែលបានអញ្ជើញមកចូលរួម និងជូនពរដល់គូស្វាមីភរិយា។ សូមជូនពរលោកអ្នក និងក្រុមគ្រួសារឱ្យមានសេចក្តីសុខ សុភមង្គល និងសុខភាពល្អ។</p>
                        <p class="guest-divider" id="receiptDivider" aria-hidden="true" hidden>✦ ✦ ✦</p>
                    </section>
                    <span class="frame-corner frame-corner--tl" aria-hidden="true"></span>
                    <span class="frame-corner frame-corner--tr" aria-hidden="true"></span>
                    <span class="frame-corner frame-corner--bl" aria-hidden="true"></span>
                    <span class="frame-corner frame-corner--br" aria-hidden="true"></span>
                </main>
            </body>
            </html>`);
        displayDocument.querySelector('link[rel="stylesheet"]').addEventListener('error', () => {
            setDisplayStatus('មិនអាចផ្ទុក CSS អេក្រង់ភ្ញៀវបានទេ — សូមបញ្ចូល guest-display.css ពេល deploy');
        });
        displayDocument.close();
        setDisplayStatus('អេក្រង់ភ្ញៀវបានបើក — អូសទៅអេក្រង់ទី២ ហើយចុច F11');
        previewGuestOnDisplay();
    }

    function clearGuestDisplay() {
        window.clearTimeout(guestDisplayResetTimer);
        guestDisplayResetTimer = null;
        if (!guestDisplayWindow || guestDisplayWindow.closed) {
            guestDisplayWindow = null;
            return;
        }

        const displayDocument = guestDisplayWindow.document;
        displayDocument.getElementById('guestReceipt').hidden = true;
        displayDocument.getElementById('guestDetails').hidden = false;
        displayDocument.getElementById('receiptThanks').hidden = true;
        displayDocument.getElementById('receiptDivider').hidden = true;
        displayDocument.getElementById('waitingMessage').hidden = false;
        displayDocument.getElementById('waitingMessage').textContent = 'សូមអរគុណដែលបានអញ្ជើញមកចូលរួមថ្ងៃដ៏ពិសេសនេះ';
    }

    function renderGuestOnDisplay(guest, isSaved) {
        if (!guestDisplayWindow || guestDisplayWindow.closed) {
            guestDisplayWindow = null;
            return false;
        }

        window.clearTimeout(guestDisplayResetTimer);
        guestDisplayResetTimer = null;
        const displayDocument = guestDisplayWindow.document;
        displayDocument.getElementById('waitingMessage').hidden = true;
        displayDocument.getElementById('guestReceipt').hidden = false;
        const details = displayDocument.getElementById('guestDetails');
        const name = displayDocument.getElementById('receiptName');
        const amount = displayDocument.getElementById('receiptAmount');
        const currency = displayDocument.getElementById('receiptCurrency');
        const address = displayDocument.getElementById('receiptAddress');
        const thanks = displayDocument.getElementById('receiptThanks');
        const divider = displayDocument.getElementById('receiptDivider');
        details.hidden = isSaved;
        thanks.hidden = !isSaved;
        divider.hidden = !isSaved;
        if (!isSaved) {
            name.textContent = guest.name || 'កំពុងបញ្ចូលឈ្មោះភ្ញៀវ...';
            amount.textContent = guest.amount !== '' && guest.amount !== undefined
                ? formatMoney(guest.amount, guest.currency)
                : 'កំពុងបញ្ចូលចំនួន...';
            currency.textContent = guest.currency === 'KHR' ? 'រៀល (៛)' : 'ដុល្លារ ($)';
            address.textContent = guest.address || 'កំពុងបញ្ចូលអាសយដ្ឋាន...';
            name.classList.toggle('placeholder', !guest.name);
            amount.classList.toggle('placeholder', guest.amount === '' || guest.amount === undefined);
            address.classList.toggle('placeholder', !guest.address);
        }

        displayDocument.getElementById('receiptStatus').textContent = isSaved
            ? 'បានកត់ត្រារួចរាល់'
            : 'សូមពិនិត្យឈ្មោះ ចំនួនចំណងដៃ និងទីតាំងខាងក្រោម';
        if (isSaved) {
            guestDisplayResetTimer = window.setTimeout(clearGuestDisplay, 10000);
        }
        return true;
    }

    function previewGuestOnDisplay() {
        const name = document.getElementById('guestName').value.trim();
        const amount = document.getElementById('amount').value;
        const address = document.getElementById('address').value.trim();
        if (!name && !amount && !address) {
            clearGuestDisplay();
            return;
        }

        renderGuestOnDisplay({
            name,
            amount,
            currency: document.getElementById('currency').value,
            address
        }, false);
    }

    function showGuestOnDisplay(guest) {
        if (!renderGuestOnDisplay(guest, true)) {
            setDisplayStatus('បានរក្សាទុកហើយ — សូមបើកអេក្រង់ភ្ញៀវដើម្បីបង្ហាញព័ត៌មាន');
            return;
        }
        setDisplayStatus('បង្ហាញសារអរគុណរយៈពេល ១០ វិនាទី');
    }

    document.getElementById('openGuestDisplay').addEventListener('click', openGuestDisplay);
    document.getElementById('cloudSignIn').addEventListener('click', () => signInToCloud(false));
    document.getElementById('cloudSignUp').addEventListener('click', () => signInToCloud(true));
    document.getElementById('cloudSignOut').addEventListener('click', signOutFromCloud);
    document.getElementById('syncNowButton').addEventListener('click', syncWithSupabase);
    document.getElementById('downloadBackupButton').addEventListener('click', downloadBackup);
    document.getElementById('restoreBackupButton').addEventListener('click', () => {
        document.getElementById('backupFileInput').click();
    });
    document.getElementById('backupFileInput').addEventListener('change', async event => {
        const file = event.target.files && event.target.files[0];
        if (!file) {
            return;
        }
        try {
            await restoreBackup(file);
        } catch (error) {
            alert(`មិនអាចស្ដារ Backup បានទេ៖ ${error.message}`);
        } finally {
            event.target.value = '';
        }
    });
    document.getElementById('printReportButton').addEventListener('click', printGuestReport);
    document.getElementById('cloudPassword').addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            signInToCloud(false);
        }
    });
    document.getElementById('guestName').addEventListener('input', previewGuestOnDisplay);
    document.getElementById('amount').addEventListener('input', previewGuestOnDisplay);
    document.getElementById('address').addEventListener('input', previewGuestOnDisplay);
    document.getElementById('currency').addEventListener('change', previewGuestOnDisplay);
    document.getElementById('configureEditPin').addEventListener('click', configureEditPin);
    document.getElementById('cancelEditButton').addEventListener('click', cancelEdit);
    document.getElementById('guestForm').addEventListener('keydown', function(event) {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
            event.preventDefault();
        }
    });

    function isValidPin(pin) {
        return /^\d{4}$/.test(pin);
    }

    function readEditPinConfig() {
        const savedPin = localStorage.getItem(editPinStorageKey);
        if (!savedPin) return null;

        const config = JSON.parse(savedPin);
        if (typeof config.salt !== 'string' || typeof config.hash !== 'string') {
            throw new Error('លេខកូដដែលបានរក្សាទុកមិនត្រឹមត្រូវ');
        }
        return config;
    }

    async function hashEditPin(pin, salt) {
        if (!window.crypto || !window.crypto.subtle) {
            throw new Error('Browser មិនគាំទ្រការផ្ទៀងផ្ទាត់លេខកូដនេះទេ');
        }

        const data = new TextEncoder().encode(salt + ':' + pin);
        const digest = await window.crypto.subtle.digest('SHA-256', data);
        return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    }

    async function createEditPinConfig(pin) {
        const randomSalt = window.crypto.getRandomValues(new Uint8Array(16));
        const salt = Array.from(randomSalt, byte => byte.toString(16).padStart(2, '0')).join('');
        return { salt, hash: await hashEditPin(pin, salt) };
    }

    function updateEditPinButton() {
        const button = document.getElementById('configureEditPin');
        button.textContent = localStorage.getItem(editPinStorageKey)
            ? 'ប្ដូរលេខកូដកែប្រែ'
            : 'កំណត់លេខកូដកែប្រែ';
    }

    async function configureEditPin() {
        let currentConfig;
        try {
            currentConfig = readEditPinConfig();
        } catch (error) {
            alert('មិនអាចអានលេខកូដដែលបានរក្សាទុកបានទេ។ សូមពិនិត្យទិន្នន័យក្នុង browser។');
            return;
        }

        if (currentConfig) {
            const currentPin = prompt('បញ្ចូលលេខកូដចាស់ ៤ ខ្ទង់ ដើម្បីប្ដូរលេខកូដ៖');
            if (currentPin === null) return;
            if (!isValidPin(currentPin)) {
                alert('លេខកូដត្រូវមាន ៤ ខ្ទង់ជាលេខប៉ុណ្ណោះ។');
                return;
            }

            try {
                if (await hashEditPin(currentPin, currentConfig.salt) !== currentConfig.hash) {
                    alert('លេខកូដចាស់មិនត្រឹមត្រូវទេ។');
                    return;
                }
            } catch (error) {
                alert('មិនអាចផ្ទៀងផ្ទាត់លេខកូដបានទេ។ សូមប្រើ browser ដែលទាន់សម័យ។');
                return;
            }
        }

        const newPin = prompt('កំណត់លេខកូដថ្មី ៤ ខ្ទង់៖');
        if (newPin === null) return;
        if (!isValidPin(newPin)) {
            alert('លេខកូដត្រូវមាន ៤ ខ្ទង់ជាលេខប៉ុណ្ណោះ។');
            return;
        }

        const confirmation = prompt('បញ្ចូលលេខកូដម្ដងទៀត ដើម្បីបញ្ជាក់៖');
        if (confirmation === null) return;
        if (confirmation !== newPin) {
            alert('លេខកូដទាំងពីរមិនដូចគ្នាទេ។ សូមសាកម្ដងទៀត។');
            return;
        }

        try {
            const pinConfig = await createEditPinConfig(newPin);
            localStorage.setItem(editPinStorageKey, JSON.stringify(pinConfig));
            updateEditPinButton();
            alert('បានកំណត់លេខកូដកែប្រែរួចរាល់។');
        } catch (error) {
            alert('មិនអាចរក្សាទុកលេខកូដបានទេ។ សូមប្រើ browser ដែលទាន់សម័យ និងពិនិត្យការកំណត់ទំហំផ្ទុក។');
        }
    }

    async function editGuest(id) {
        let pinConfig;
        try {
            pinConfig = readEditPinConfig();
        } catch (error) {
            alert('មិនអាចអានលេខកូដកែប្រែបានទេ។ សូមពិនិត្យការកំណត់លេខកូដ។');
            return;
        }
        if (!pinConfig) {
            alert('មិនទាន់មានលេខកូដទេ។ សូមចុច «កំណត់លេខកូដកែប្រែ» ជាមុនសិន។');
            return;
        }

        const pin = prompt('បញ្ចូលលេខកូដ ៤ ខ្ទង់ ដើម្បីកែប្រែទិន្នន័យ៖');
        if (pin === null) return;
        if (!isValidPin(pin)) {
            alert('លេខកូដត្រូវមាន ៤ ខ្ទង់ជាលេខប៉ុណ្ណោះ។');
            return;
        }

        try {
            if (await hashEditPin(pin, pinConfig.salt) !== pinConfig.hash) {
                alert('លេខកូដមិនត្រឹមត្រូវទេ។ មិនបានចូលកែប្រែទិន្នន័យឡើយ។');
                return;
            }
        } catch (error) {
            alert('មិនអាចផ្ទៀងផ្ទាត់លេខកូដបានទេ។ សូមប្រើ browser ដែលទាន់សម័យ។');
            return;
        }

        if (editingGuestId) {
            alert('សូមរក្សាទុក ឬបោះបង់ការកែប្រែបច្ចុប្បន្នជាមុនសិន។');
            return;
        }

        const formHasUnsavedInput = ['guestName', 'amount', 'address'].some(id =>
            document.getElementById(id).value.trim()
        );
        if (formHasUnsavedInput && !confirm('ព័ត៌មានដែលកំពុងបញ្ចូលនឹងត្រូវលុបចោល។ តើបន្តកែប្រែមែនទេ?')) {
            return;
        }

        const guest = guests.find(item => item.id === id);
        if (!guest) {
            alert('រកមិនឃើញទិន្នន័យនេះទេ។ សូមផ្ទុកទំព័រឡើងវិញ។');
            return;
        }

        showView('input');
        document.getElementById('guestId').value = guest.id;
        document.getElementById('guestName').value = guest.name;
        document.getElementById('amount').value = guest.amount;
        document.getElementById('currency').value = guest.currency === 'KHR' ? 'KHR' : 'USD';
        document.getElementById('paymentType').value = guest.paymentType;
        document.getElementById('address').value = guest.address || '';
        editingGuestId = guest.id;
        document.getElementById('saveGuestButton').textContent = 'រក្សាទុកការកែប្រែ';
        document.getElementById('cancelEditButton').hidden = false;
        document.getElementById('guestName').focus();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function cancelEdit() {
        editingGuestId = null;
        document.getElementById('guestForm').reset();
        document.getElementById('saveGuestButton').textContent = 'រក្សាទុកទិន្នន័យ';
        document.getElementById('cancelEditButton').hidden = true;
        updateUI();
        clearGuestDisplay();
    }

    function showView(viewName) {
        const panels = Array.from(document.querySelectorAll('[data-view-panel]'));
        const selectedPanel = panels.find(panel => panel.dataset.viewPanel === viewName);
        if (!selectedPanel) {
            console.error('Unknown application view:', viewName);
            return;
        }

        panels.forEach(panel => {
            panel.hidden = panel !== selectedPanel;
        });
        document.querySelectorAll('[data-view-target]').forEach(button => {
            const isActive = button.dataset.viewTarget === viewName;
            button.classList.toggle('is-active', isActive);
            if (isActive) {
                button.setAttribute('aria-current', 'page');
            } else {
                button.removeAttribute('aria-current');
            }
        });

        if (viewName === 'guest-list') {
            renderTable();
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    document.querySelectorAll('[data-view-target]').forEach(button => {
        button.addEventListener('click', event => {
            showView(button.dataset.viewTarget);
            if (event.detail > 0) {
                button.blur();
            }
        });
    });
    updateEditPinButton();

    function generateNextId() {
        if (guests.length === 0) return '00001';
        let maxId = Math.max(...guests.map(g => parseInt(g.id, 10)));
        return String(maxId + 1).padStart(5, '0');
    }

    function formatMoney(num, currency) {
        const val = parseFloat(num) || 0;
        const formatted = val.toLocaleString('en-US', { maximumFractionDigits: 2 });
        return currency === 'USD' ? `$${formatted}` : `${formatted} ៛`;
    }

    function updateUI() {
        document.getElementById('guestId').value = generateNextId();
        renderTable();
        updateSummary();
    }

    function updateSummary() {
        document.getElementById('totalGuests').innerText = guests.length + ' នាក់';

        const totals = calculateGuestTotals();

        document.getElementById('grandTotalUSD').innerText = 'សរុបដុល្លារ៖ ' + formatMoney(totals.USD.total, 'USD');
        document.getElementById('grandTotalKHR').innerText = 'សរុបរៀល៖ ' + formatMoney(totals.KHR.total, 'KHR');

        document.getElementById('cashUSD').innerText = 'ដុល្លារ៖ ' + formatMoney(totals.USD['សាច់ប្រាក់សុទ្ធ'], 'USD');
        document.getElementById('cashKHR').innerText = 'រៀល៖ ' + formatMoney(totals.KHR['សាច់ប្រាក់សុទ្ធ'], 'KHR');

        document.getElementById('abaUSD').innerText = 'ដុល្លារ៖ ' + formatMoney(totals.USD['ABA'], 'USD');
        document.getElementById('abaKHR').innerText = 'រៀល៖ ' + formatMoney(totals.KHR['ABA'], 'KHR');

        document.getElementById('acledaUSD').innerText = 'ដុល្លារ៖ ' + formatMoney(totals.USD['ACLEDA'], 'USD');
        document.getElementById('acledaKHR').innerText = 'រៀល៖ ' + formatMoney(totals.KHR['ACLEDA'], 'KHR');
    }

    function calculateGuestTotals() {
        const totals = {
            USD: { total: 0, 'សាច់ប្រាក់សុទ្ធ': 0, 'ABA': 0, 'ACLEDA': 0 },
            KHR: { total: 0, 'សាច់ប្រាក់សុទ្ធ': 0, 'ABA': 0, 'ACLEDA': 0 }
        };

        guests.forEach(g => {
            const amt = parseFloat(g.amount) || 0;
            const curr = g.currency === 'KHR' ? 'KHR' : 'USD';
            const pay = g.paymentType;

            totals[curr].total += amt;
            if (totals[curr][pay] !== undefined) {
                totals[curr][pay] += amt;
            }
        });
        return totals;
    }

    document.getElementById('guestForm').addEventListener('submit', function(e) {
        e.preventDefault();

        const previousGuests = guests.slice();
        const previousQueue = syncQueue.slice();
        const existingGuest = editingGuestId
            ? guests.find(guest => guest.id === editingGuestId)
            : null;
        const newGuest = {
            id: document.getElementById('guestId').value,
            syncId: existingGuest ? existingGuest.syncId : createSyncId(),
            name: document.getElementById('guestName').value.trim(),
            amount: document.getElementById('amount').value,
            currency: document.getElementById('currency').value,
            paymentType: document.getElementById('paymentType').value,
            address: document.getElementById('address').value.trim()
        };
        const amountValue = Number(newGuest.amount);
        if (!newGuest.amount || !Number.isFinite(amountValue) || amountValue < 0) {
            alert('ចំនួនចំណងដៃត្រូវជាលេខសូន្យ ឬធំជាងសូន្យ។');
            document.getElementById('amount').focus();
            return;
        }

        const duplicateGuest = guests.find(guest => (
            guest.id !== newGuest.id &&
            guest.name.trim().toLocaleLowerCase() === newGuest.name.toLocaleLowerCase()
        ));
        if (duplicateGuest && !confirm(`មានភ្ញៀវឈ្មោះ "${duplicateGuest.name}" រួចហើយ។ តើអ្នកចង់រក្សាទុកជាភ្ញៀវផ្សេងទៀតមែនទេ?`)) {
            return;
        }

        if (editingGuestId) {
            const guestIndex = guests.findIndex(guest => guest.id === editingGuestId);
            if (guestIndex === -1) {
                alert('រកមិនឃើញទិន្នន័យសម្រាប់កែប្រែទេ។ សូមផ្ទុកទំព័រឡើងវិញ។');
                return;
            }

            guests[guestIndex] = newGuest;
        } else {
            guests.push(newGuest);
        }

        enqueueGuestUpsert(newGuest, false);
        try {
            persistGuestData();
        } catch (error) {
            guests = previousGuests;
            syncQueue = previousQueue;
            alert('មិនអាចរក្សាទុកទិន្នន័យក្នុងឧបករណ៍បានទេ។ សូមពិនិត្យទំហំផ្ទុក browser។');
            return;
        }

        editingGuestId = null;
        document.getElementById('saveGuestButton').textContent = 'រក្សាទុកទិន្នន័យ';
        document.getElementById('cancelEditButton').hidden = true;
        showGuestOnDisplay(newGuest);

        document.getElementById('guestName').value = '';
        document.getElementById('amount').value = '';
        document.getElementById('address').value = '';
        document.getElementById('guestName').focus();

        updateUI();
        syncWithSupabase();
    });

    function renderTable() {
        const tbody = document.getElementById('guestTableBody');
        const filter = document.getElementById('searchInput').value.toLowerCase();
        tbody.innerHTML = '';

        const filteredGuests = guests.slice().reverse().filter(g =>
            g.name.toLowerCase().includes(filter) ||
            g.id.includes(filter) ||
            (g.address && g.address.toLowerCase().includes(filter))
        );

        filteredGuests.forEach((guest) => {
            const curr = guest.currency === 'KHR' ? 'KHR' : 'USD';
            const currLabel = curr === 'USD' ? 'ដុល្លារ ($)' : 'រៀល (៛)';
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong>${guest.id}</strong></td>
                <td>${guest.name}</td>
                <td><strong>${formatMoney(guest.amount, curr)}</strong></td>
                <td>${currLabel}</td>
                <td>${guest.paymentType}</td>
                <td>${guest.address || '-'}</td>
                <td>
                    <div class="row-actions">
                        <button type="button" class="btn-edit" onclick="editGuest('${guest.id}')">កែប្រែ</button>
                        <button type="button" class="btn-delete" onclick="deleteGuest('${guest.id}')">លុប</button>
                    </div>
                </td>
            `;
            tbody.appendChild(tr);
        });
    }

    function deleteGuest(id) {
        const guest = guests.find(item => item.id === id);
        if (!guest) {
            alert('រកមិនឃើញទិន្នន័យសម្រាប់លុបទេ។ សូមផ្ទុកបញ្ជីឡើងវិញ។');
            return;
        }
        if (confirm(`តើអ្នកពិតជាចង់លុបភ្ញៀវ "${guest.name}" លេខរៀង ${id} មែនទេ? ការលុបនេះជាអចិន្ត្រៃយ៍ពី Supabase ហើយមិនអាចស្ដារវិញបានទេ។`)) {
            const previousGuests = guests.slice();
            const previousQueue = syncQueue.slice();
            guests = guests.filter(g => g.id !== id);
            enqueueGuestDelete(guest.syncId);
            try {
                persistGuestData();
            } catch (error) {
                guests = previousGuests;
                syncQueue = previousQueue;
                alert('មិនអាចលុបទិន្នន័យក្នុងឧបករណ៍បានទេ។ សូមពិនិត្យទំហំផ្ទុក browser។');
                return;
            }
            updateUI();
            syncWithSupabase();
        }
    }

    function exportToCSV() {
        if (guests.length === 0) {
            alert('មិនទាន់មានទិន្នន័យសម្រាប់ទាញយកទេ!');
            return;
        }

        let csvContent = "\uFEFF";
        csvContent += "លេខរៀង,ឈ្មោះភ្ញៀវ,ចំនួនទឹកប្រាក់,រូបិយប័ណ្ណ,ប្រភេទការទូទាត់,អាសយដ្ឋាន\n";

        guests.forEach(g => {
            const currLabel = g.currency === 'KHR' ? 'រៀល' : 'ដុល្លារ';
            let row = [
                `"${g.id}"`,
                `"${g.name.replace(/"/g, '""')}"`,
                g.amount,
                `"${currLabel}"`,
                `"${g.paymentType}"`,
                `"${(g.address || '').replace(/"/g, '""')}"`
            ].join(",");
            csvContent += row + "\n";
        });

        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement("a");
        const url = URL.createObjectURL(blob);
        link.setAttribute("href", url);
        link.setAttribute("download", "បញ្ជីឈ្មោះភ្ញៀវមង្គលការ.csv");
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }

    function downloadBackup() {
        const backup = {
            format: 'wedding-guest-backup',
            version: 1,
            exportedAt: new Date().toISOString(),
            guests: guests.map(guest => ({ ...guest }))
        };
        const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8;' });
        const link = document.createElement('a');
        const url = URL.createObjectURL(blob);
        link.href = url;
        link.download = `wedding-guests-backup-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function restoreBackup(file) {
        const backup = JSON.parse(await file.text());
        if (!backup || backup.format !== 'wedding-guest-backup' || backup.version !== 1 || !Array.isArray(backup.guests)) {
            throw new Error('ឯកសារ Backup មិនត្រឹមត្រូវ ឬមិនគាំទ្រទេ។');
        }

        const existingIds = new Set(guests.map(guest => guest.syncId));
        const importedIds = new Set();
        const additions = [];
        let nextGuestNumber = guests.reduce((maximum, guest) => (
            Math.max(maximum, Number.parseInt(guest.id, 10) || 0)
        ), 0) + 1;
        const validSyncId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

        backup.guests.forEach(source => {
            if (!source || typeof source !== 'object' || typeof source.name !== 'string' || !source.name.trim()) {
                throw new Error('Backup មានភ្ញៀវដែលគ្មានឈ្មោះត្រឹមត្រូវ។');
            }
            const amount = Number(source.amount);
            if (
                !['string', 'number'].includes(typeof source.amount) ||
                (typeof source.amount === 'string' && !source.amount.trim()) ||
                !Number.isFinite(amount) ||
                amount < 0
            ) {
                throw new Error(`ចំនួនចំណងដៃរបស់ "${source.name}" មិនត្រឹមត្រូវទេ។`);
            }
            if (!['KHR', 'USD'].includes(source.currency)) {
                throw new Error(`រូបិយប័ណ្ណរបស់ "${source.name}" មិនត្រឹមត្រូវទេ។`);
            }
            if (!['សាច់ប្រាក់សុទ្ធ', 'ABA', 'ACLEDA'].includes(source.paymentType)) {
                throw new Error(`វិធីទូទាត់របស់ "${source.name}" មិនត្រឹមត្រូវទេ។`);
            }
            if (source.address !== undefined && typeof source.address !== 'string') {
                throw new Error(`អាសយដ្ឋានរបស់ "${source.name}" មិនត្រឹមត្រូវទេ។`);
            }

            const syncId = typeof source.syncId === 'string' && validSyncId.test(source.syncId)
                ? source.syncId
                : createSyncId();
            if (importedIds.has(syncId)) {
                throw new Error('Backup មានលេខសម្គាល់ភ្ញៀវស្ទួនគ្នា។');
            }
            importedIds.add(syncId);
            if (existingIds.has(syncId)) {
                return;
            }
            existingIds.add(syncId);
            additions.push({
                id: String(nextGuestNumber++).padStart(5, '0'),
                syncId,
                name: source.name.trim(),
                amount: String(amount),
                currency: source.currency,
                paymentType: source.paymentType,
                address: source.address || ''
            });
        });

        if (additions.length === 0) {
            alert('មិនមានភ្ញៀវថ្មីសម្រាប់ស្ដារទេ។ ភ្ញៀវទាំងអស់មានក្នុងឧបករណ៍នេះរួចហើយ។');
            return;
        }
        if (!confirm(`រកឃើញភ្ញៀវថ្មី ${additions.length} នាក់។ កម្មវិធីនឹងបន្ថែមពួកគេ ដោយមិនលុប ឬជំនួសទិន្នន័យដែលមានស្រាប់។ បន្តមែនទេ?`)) {
            return;
        }

        const previousGuests = guests.slice();
        const previousQueue = syncQueue.slice();
        guests = guests.concat(additions);
        additions.forEach(guest => enqueueGuestUpsert(guest, false));
        try {
            persistGuestData();
        } catch (error) {
            guests = previousGuests;
            syncQueue = previousQueue;
            alert('មិនអាចរក្សាទុកទិន្នន័យ Backup ក្នុងឧបករណ៍បានទេ។ សូមពិនិត្យទំហំផ្ទុក browser។');
            return;
        }
        updateUI();
        setCloudSyncStatus(`បានបន្ថែមភ្ញៀវ ${additions.length} នាក់ពី Backup។`, 'success');
        syncWithSupabase();
    }

    function printGuestReport() {
        const totals = calculateGuestTotals();
        const summary = document.getElementById('printReportSummary');
        const body = document.getElementById('printReportBody');
        summary.innerHTML = '';
        body.innerHTML = '';
        document.getElementById('printReportDate').textContent = `កាលបរិច្ឆេទ៖ ${new Date().toLocaleString('km-KH')}`;

        const summaryItems = [
            `ចំនួនភ្ញៀវ៖ ${guests.length} នាក់`,
            `សរុបដុល្លារ៖ ${formatMoney(totals.USD.total, 'USD')}`,
            `សរុបរៀល៖ ${formatMoney(totals.KHR.total, 'KHR')}`,
            `Cash: ${formatMoney(totals.USD['សាច់ប្រាក់សុទ្ធ'], 'USD')} / ${formatMoney(totals.KHR['សាច់ប្រាក់សុទ្ធ'], 'KHR')}`,
            `ABA: ${formatMoney(totals.USD.ABA, 'USD')} / ${formatMoney(totals.KHR.ABA, 'KHR')}`,
            `ACLEDA: ${formatMoney(totals.USD.ACLEDA, 'USD')} / ${formatMoney(totals.KHR.ACLEDA, 'KHR')}`
        ];
        summaryItems.forEach(text => {
            const item = document.createElement('div');
            item.textContent = text;
            summary.appendChild(item);
        });

        guests.slice().reverse().forEach(guest => {
            const row = document.createElement('tr');
            const values = [
                guest.id,
                guest.name,
                formatMoney(guest.amount, guest.currency),
                guest.currency === 'KHR' ? 'រៀល' : 'ដុល្លារ',
                guest.paymentType,
                guest.address || '-'
            ];
            values.forEach(value => {
                const cell = document.createElement('td');
                cell.textContent = value;
                row.appendChild(cell);
            });
            body.appendChild(row);
        });

        document.getElementById('printReport').hidden = false;
        window.print();
    }

    function registerServiceWorker() {
        const note = document.getElementById('pwaNote');
        const isLocalhost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
        if (location.protocol !== 'https:' && !isLocalhost) {
            note.hidden = false;
            note.textContent = 'ដំឡើងលើ Home Screen ត្រូវការបើកតាម HTTPS ឬ localhost។';
            return;
        }

        if (!('serviceWorker' in navigator)) {
            note.hidden = false;
            note.textContent = 'កម្មវិធីរុករកនេះមិនគាំទ្រ Service Worker ទេ។';
            console.error('Service Workers are not supported in this browser.');
            return;
        }

        navigator.serviceWorker.register('./sw.js').catch(error => {
            note.hidden = false;
            note.textContent = 'មិនអាចបើកមុខងារប្រើក្រៅបណ្ដាញបានទេ។';
            console.error('Service worker registration failed:', error);
        });
    }

    updateUI();
    registerServiceWorker();
    updateCloudAccountUI();
    if (cloudSession) {
        syncWithSupabase();
    } else {
        setCloudSyncStatus('ទិន្នន័យរក្សាទុកក្នុងឧបករណ៍ — ចូលគណនីដើម្បីសមកាលកម្ម។');
    }

    window.addEventListener('online', syncWithSupabase);
    window.addEventListener('offline', () => {
        setCloudSyncStatus('គ្មានអ៊ីនធឺណិត — ទិន្នន័យថ្មីរង់ចាំសមកាលកម្ម។');
    });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
            syncWithSupabase();
        }
    });
    window.addEventListener('afterprint', () => {
        document.getElementById('printReport').hidden = true;
    });
    window.setInterval(() => {
        if (!document.hidden && cloudSession) {
            syncWithSupabase();
        }
    }, 15000);

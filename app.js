let guests = JSON.parse(localStorage.getItem('weddingGuestsV2')) || [];
    let guestDisplayWindow = null;
    let guestDisplayResetTimer = null;
    let editingGuestId = null;
    const editPinStorageKey = 'weddingGuestEditPinV1';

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

        let totals = {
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

        document.getElementById('grandTotalUSD').innerText = 'សរុបដុល្លារ៖ ' + formatMoney(totals.USD.total, 'USD');
        document.getElementById('grandTotalKHR').innerText = 'សរុបរៀល៖ ' + formatMoney(totals.KHR.total, 'KHR');

        document.getElementById('cashUSD').innerText = 'ដុល្លារ៖ ' + formatMoney(totals.USD['សាច់ប្រាក់សុទ្ធ'], 'USD');
        document.getElementById('cashKHR').innerText = 'រៀល៖ ' + formatMoney(totals.KHR['សាច់ប្រាក់សុទ្ធ'], 'KHR');

        document.getElementById('abaUSD').innerText = 'ដុល្លារ៖ ' + formatMoney(totals.USD['ABA'], 'USD');
        document.getElementById('abaKHR').innerText = 'រៀល៖ ' + formatMoney(totals.KHR['ABA'], 'KHR');

        document.getElementById('acledaUSD').innerText = 'ដុល្លារ៖ ' + formatMoney(totals.USD['ACLEDA'], 'USD');
        document.getElementById('acledaKHR').innerText = 'រៀល៖ ' + formatMoney(totals.KHR['ACLEDA'], 'KHR');
    }

    document.getElementById('guestForm').addEventListener('submit', function(e) {
        e.preventDefault();

        const newGuest = {
            id: document.getElementById('guestId').value,
            name: document.getElementById('guestName').value.trim(),
            amount: document.getElementById('amount').value,
            currency: document.getElementById('currency').value,
            paymentType: document.getElementById('paymentType').value,
            address: document.getElementById('address').value.trim()
        };

        if (editingGuestId) {
            const guestIndex = guests.findIndex(guest => guest.id === editingGuestId);
            if (guestIndex === -1) {
                alert('រកមិនឃើញទិន្នន័យសម្រាប់កែប្រែទេ។ សូមផ្ទុកទំព័រឡើងវិញ។');
                return;
            }

            const previousGuest = guests[guestIndex];
            guests[guestIndex] = newGuest;
            try {
                localStorage.setItem('weddingGuestsV2', JSON.stringify(guests));
            } catch (error) {
                guests[guestIndex] = previousGuest;
                alert('មិនអាចរក្សាទុកការកែប្រែបានទេ។ សូមពិនិត្យការកំណត់ទំហំផ្ទុករបស់ browser។');
                return;
            }
        } else {
            guests.push(newGuest);
            try {
                localStorage.setItem('weddingGuestsV2', JSON.stringify(guests));
            } catch (error) {
                guests.pop();
                alert('មិនអាចរក្សាទុកទិន្នន័យបានទេ។ សូមពិនិត្យការកំណត់ទំហំផ្ទុករបស់ browser។');
                return;
            }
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
        if (confirm('តើអ្នកពិតជាចង់លុបទិន្នន័យលេខរៀង ' + id + ' មែនទេ?')) {
            guests = guests.filter(g => g.id !== id);
            localStorage.setItem('weddingGuestsV2', JSON.stringify(guests));
            updateUI();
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

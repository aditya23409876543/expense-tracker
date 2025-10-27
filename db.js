// db.js
// Firebase initialization helper. If no Firebase config is provided, export a simple
// local fallback implementation (fake auth + localStorage-backed collections) so
// the app can run offline during development.

// Attempt to load the real Firebase SDK only when a config is supplied.
async function tryLoadFirebase() {
    // We purposely leave this dynamic import as a function so bundlers/servers
    // that don't include Firebase won't fail at module parse time.
    const mod = await import('https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js').catch(() => null);
    return mod;
}

// When real Firebase is initialized, we'll store handles here so exported
// wrappers can prefer the real SDK over the local fallback.
let REAL = null;

function makeLocalStore() {
    const KEY = 'fake_expense_db_v1';
    let listeners = []; // { path, callback, filter }

    function load() {
        try {
            const raw = localStorage.getItem(KEY);
            return raw ? JSON.parse(raw) : { expenseGroups: {} };
        } catch (e) {
            return { expenseGroups: {} };
        }
    }

    function save(state) {
        localStorage.setItem(KEY, JSON.stringify(state));
    }

    function notifyAll() {
        listeners.forEach(l => {
            const snap = getSnapshotForListener(l);
            try { l.callback(snap); } catch (e) { console.error('listener error', e); }
        });
    }

    function getSnapshotForListener(listener) {
        const state = load();
        const path = listener.path;
        // very small ad-hoc path handling used by the app
        if (path.includes('/expenseGroups') && path.endsWith('/transactions')) {
            // path: /.../expenseGroups/{groupId}/transactions
            const parts = path.split('/').filter(Boolean);
            const idx = parts.indexOf('expenseGroups');
            const groupId = parts[idx + 1];
            const txs = state.expenseGroups[groupId] && state.expenseGroups[groupId].transactions ? state.expenseGroups[groupId].transactions : {};
            const docs = Object.keys(txs).map(id => {
                const docData = { ...txs[id] };
                docData.id = id; // Always ensure id is present
                return {
                    id,
                    data: () => docData
                };
            });
            return { empty: docs.length === 0, docs };
        }

        if (path.endsWith('/expenseGroups')) {
            const groups = state.expenseGroups || {};
            let docs = Object.keys(groups).map(id => {
                const docData = { ...groups[id] };
                docData.id = id; // Always ensure id is present
                return {
                    id,
                    data: () => docData
                };
            });
            // apply optional where filter
            if (listener.filter && listener.filter.type === 'array-contains') {
                const { field, value } = listener.filter;
                docs = docs.filter(d => {
                    const data = d.data();
                    return data && Array.isArray(data[field]) && data[field].includes(value);
                });
            }
            return { empty: docs.length === 0, docs };
        }

        // default empty
        return { empty: true, docs: [] };
    }

    function addListener(path, callback, filter) {
        const l = { path, callback, filter };
        listeners.push(l);
        // immediate call
        try { callback(getSnapshotForListener(l)); } catch (e) { console.error(e); }
        return () => { listeners = listeners.filter(x => x !== l); };
    }

    function addDoc(path, data) {
        const state = load();
        if (path.endsWith('/expenseGroups')) {
            const id = `g_${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
            state.expenseGroups[id] = { id, transactions: {}, ...data };
            save(state);
            notifyAll();
            return Promise.resolve({ id });
        }

        if (path.includes('/expenseGroups') && path.endsWith('/transactions')) {
            const parts = path.split('/').filter(Boolean);
            const idx = parts.indexOf('expenseGroups');
            const groupId = parts[idx + 1];
            if (!state.expenseGroups[groupId]) {
                console.error('Attempted to add transaction to non-existent group:', groupId);
                return Promise.reject(new Error('Group not found'));
            }
            const txId = `t_${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
            state.expenseGroups[groupId].transactions = state.expenseGroups[groupId].transactions || {};
            state.expenseGroups[groupId].transactions[txId] = { id: txId, ...data };
            save(state);
            notifyAll();
            return Promise.resolve({ id: txId });
        }

        // fallback: store under a flat key
        const id = `x_${Date.now()}_${Math.random().toString(36).slice(2,8)}`;
        state[id] = data;
        save(state);
        notifyAll();
        return Promise.resolve({ id });
    }

    function updateDoc(ref, data) {
        const state = load();
        const path = ref.path;
        if (path.includes('/expenseGroups') && ref.id) {
            const parts = path.split('/').filter(Boolean);
            const idx = parts.indexOf('expenseGroups');
            const groupId = parts[idx + 1];
            if (parts.includes('transactions')) {
                const txId = ref.id;
                state.expenseGroups[groupId].transactions[txId] = Object.assign({}, state.expenseGroups[groupId].transactions[txId] || {}, processSpecials(state.expenseGroups[groupId].transactions[txId], data));
                save(state);
                notifyAll();
                return Promise.resolve();
            } else {
                // update group
                state.expenseGroups[groupId] = Object.assign({}, state.expenseGroups[groupId] || {}, processSpecials(state.expenseGroups[groupId], data));
                save(state);
                notifyAll();
                return Promise.resolve();
            }
        }
        return Promise.reject(new Error('updateDoc: unsupported path'));
    }

    function deleteDoc(ref) {
        const state = load();
        const path = ref.path;
        if (path.includes('/expenseGroups') && ref.id) {
            const parts = path.split('/').filter(Boolean);
            const idx = parts.indexOf('expenseGroups');
            const groupId = parts[idx + 1];
            if (parts.includes('transactions')) {
                const txId = ref.id;
                if (state.expenseGroups[groupId] && state.expenseGroups[groupId].transactions) {
                    delete state.expenseGroups[groupId].transactions[txId];
                    save(state);
                    notifyAll();
                    return Promise.resolve();
                }
            }
        }
        return Promise.reject(new Error('deleteDoc: unsupported path'));
    }

    function docRef(path, id) {
        return { path, id };
    }

    function processSpecials(existing, incoming) {
        const out = Object.assign({}, existing);
        for (const k of Object.keys(incoming)) {
            const v = incoming[k];
            if (v && v.__op === 'arrayUnion') {
                out[k] = Array.isArray(out[k]) ? out[k] : [];
                v.values.forEach(val => { if (!out[k].includes(val)) out[k].push(val); });
            } else {
                out[k] = v;
            }
        }
        return out;
    }

    function arrayUnion(...values) { return { __op: 'arrayUnion', values }; }

    function queryWrapper(collectionRef, whereClause) {
        return { type: 'query', collectionRef, where: whereClause };
    }

    function where(field, op, value) {
        if (op === 'array-contains') {
            return { type: 'where', field, op, value };
        }
        return { type: 'where', field, op, value };
    }

    function onSnapshot(refOrQuery, callback) {
        if (refOrQuery && refOrQuery.type === 'query') {
            const path = refOrQuery.collectionRef.path;
            const filter = refOrQuery.where && refOrQuery.where.op === 'array-contains' ? { type: 'array-contains', field: refOrQuery.where.field, value: refOrQuery.where.value } : null;
            return addListener(path, callback, filter);
        }
        // collectionRef
        const path = refOrQuery.path;
        return addListener(path, callback, null);
    }

    return {
        addDoc: (collectionRef, data) => addDoc(collectionRef.path, data).then(res => ({ id: res.id })),
        updateDoc: (ref, data) => updateDoc(ref, data),
        deleteDoc: (ref) => deleteDoc(ref),
        doc: (db, path, id) => docRef(path, id),
        collection: (db, path) => ({ path }),
        query: (collectionRef, whereClause) => queryWrapper(collectionRef, whereClause),
        where,
        onSnapshot,
        arrayUnion
    };
}



// Create singleton fallback auth and local store so different exported helpers
// share the same in-memory/localStorage state.
const _local = makeLocalStore();
const FAKE_AUTH = (function() {
    let currentUser = null;
    const subs = [];
    function notify() { subs.forEach(s => { try { s(currentUser); } catch (e) { console.error(e); } }); }
    return {
        signInAnonymously: () => { currentUser = { uid: 'local-user' }; notify(); return Promise.resolve(currentUser); },
        signInWithEmailAndPassword: (auth, email, pass) => { currentUser = { uid: `user_${email}`, email }; notify(); return Promise.resolve(currentUser); },
        createUserWithEmailAndPassword: (auth, email, pass) => { currentUser = { uid: `user_${email}`, email }; notify(); return Promise.resolve(currentUser); },
        signOut: () => { currentUser = null; notify(); return Promise.resolve(); },
        onAuthStateChanged: (auth, cb) => { subs.push(cb); cb(currentUser); return () => { const i = subs.indexOf(cb); if (i>=0) subs.splice(i,1); }; }
    };
})();

// initFirebase should return the real Firebase services if a config is provided.
// If no config is present we return the singleton fake auth and local store.
export async function initFirebase(firebaseConfig) {
    if (firebaseConfig) {
        try {
            // Dynamically import the modular Firebase SDK from CDN
            const appMod = await import('https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js');
            const authMod = await import('https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js');
            const firestoreMod = await import('https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js');

            const app = appMod.initializeApp(firebaseConfig);
            const auth = authMod.getAuth(app);
            const db = firestoreMod.getFirestore(app);

            // Store REAL handles and references to SDK functions
            REAL = {
                app,
                auth,
                db,
                fns: {
                    collection: firestoreMod.collection,
                    doc: firestoreMod.doc,
                    addDoc: firestoreMod.addDoc,
                    updateDoc: firestoreMod.updateDoc,
                    deleteDoc: firestoreMod.deleteDoc,
                    query: firestoreMod.query,
                    where: firestoreMod.where,
                    onSnapshot: firestoreMod.onSnapshot,
                    arrayUnion: firestoreMod.arrayUnion,
                    // auth fns
                    signInAnonymously: authMod.signInAnonymously,
                    signInWithEmailAndPassword: authMod.signInWithEmailAndPassword,
                    createUserWithEmailAndPassword: authMod.createUserWithEmailAndPassword,
                    signOut: authMod.signOut,
                    onAuthStateChanged: authMod.onAuthStateChanged
                }
            };

            return { app, auth, db };
        } catch (e) {
            console.error('Failed to initialize Firebase SDK, falling back to local store:', e);
            // fall through to local fallback
        }
    }
    return { app: null, auth: FAKE_AUTH, db: _local };
}

// Exports: wrappers that prefer real SDK objects when provided (i.e. when the
// `auth` or `db` argument has the expected methods), otherwise they use the
// singleton fallback implementations above.

export const signInWithCustomToken = async () => { return Promise.reject(new Error('signInWithCustomToken not supported in local mode')); };
export const signInAnonymously = async (authArg, ...rest) => {
    if (REAL && REAL.fns && REAL.fns.signInAnonymously) return REAL.fns.signInAnonymously(REAL.auth, ...rest);
    if (authArg && typeof authArg.signInAnonymously === 'function') return authArg.signInAnonymously(...rest);
    return FAKE_AUTH.signInAnonymously(...rest);
};
export const onAuthStateChanged = (authArg, cb) => {
    if (REAL && REAL.fns && REAL.fns.onAuthStateChanged) return REAL.fns.onAuthStateChanged(REAL.auth, cb);
    if (authArg && typeof authArg.onAuthStateChanged === 'function') return authArg.onAuthStateChanged(authArg, cb);
    return FAKE_AUTH.onAuthStateChanged(authArg, cb);
};
export const signInWithEmailAndPassword = (authArg, email, pass) => {
    if (REAL && REAL.fns && REAL.fns.signInWithEmailAndPassword) return REAL.fns.signInWithEmailAndPassword(REAL.auth, email, pass);
    if (authArg && typeof authArg.signInWithEmailAndPassword === 'function') return authArg.signInWithEmailAndPassword(authArg, email, pass);
    return FAKE_AUTH.signInWithEmailAndPassword(authArg, email, pass);
};
export const createUserWithEmailAndPassword = (authArg, email, pass) => {
    if (REAL && REAL.fns && REAL.fns.createUserWithEmailAndPassword) return REAL.fns.createUserWithEmailAndPassword(REAL.auth, email, pass);
    if (authArg && typeof authArg.createUserWithEmailAndPassword === 'function') return authArg.createUserWithEmailAndPassword(authArg, email, pass);
    return FAKE_AUTH.createUserWithEmailAndPassword(authArg, email, pass);
};
export const signOut = (authArg) => {
    if (REAL && REAL.fns && REAL.fns.signOut) return REAL.fns.signOut(REAL.auth);
    if (authArg && typeof authArg.signOut === 'function') return authArg.signOut();
    return FAKE_AUTH.signOut();
};

export const collection = (dbArg, path) => {
    if (REAL && REAL.fns && REAL.fns.collection) return REAL.fns.collection(REAL.db, path);
    if (dbArg && typeof dbArg.collection === 'function') return dbArg.collection(dbArg, path);
    return _local.collection(dbArg, path);
};
export const query = (collectionRef, whereClause) => {
    if (REAL && REAL.fns && REAL.fns.query) return REAL.fns.query(collectionRef, whereClause);
    return _local.query(collectionRef, whereClause);
};
export const where = (field, op, value) => {
    if (REAL && REAL.fns && REAL.fns.where) return REAL.fns.where(field, op, value);
    return _local.where(field, op, value);
};
export const onSnapshot = (refOrQuery, cb) => {
    if (REAL && REAL.fns && REAL.fns.onSnapshot) return REAL.fns.onSnapshot(refOrQuery, cb);
    return _local.onSnapshot(refOrQuery, cb);
};
export const addDoc = (collectionRef, data) => {
    if (REAL && REAL.fns && REAL.fns.addDoc) return REAL.fns.addDoc(collectionRef, data).then(res => ({ id: res.id }));
    return _local.addDoc(collectionRef, data).then(res => ({ id: res.id }));
};
export const updateDoc = (ref, data) => {
    if (REAL && REAL.fns && REAL.fns.updateDoc) return REAL.fns.updateDoc(ref, data);
    return _local.updateDoc(ref, data);
};
export const arrayUnion = (...vals) => {
    if (REAL && REAL.fns && REAL.fns.arrayUnion) return REAL.fns.arrayUnion(...vals);
    return _local.arrayUnion(...vals);
};
export const deleteDoc = (ref) => {
    if (REAL && REAL.fns && REAL.fns.deleteDoc) return REAL.fns.deleteDoc(ref);
    return _local.deleteDoc(ref);
};
export const doc = (dbArg, path, id) => {
    if (REAL && REAL.fns && REAL.fns.doc) return REAL.fns.doc(REAL.db, path, id);
    if (dbArg && typeof dbArg.doc === 'function') return dbArg.doc(dbArg, path, id);
    return _local.doc(dbArg, path, id);
};

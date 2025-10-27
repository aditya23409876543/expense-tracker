// app.js
// Main application logic moved out of index.html
import {
    initFirebase,
    signInWithCustomToken,
    signInAnonymously,
    onAuthStateChanged,
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    signOut,
    collection,
    query,
    where,
    onSnapshot,
    addDoc,
    updateDoc,
    arrayUnion,
    deleteDoc,
    doc
} from './db.js';

// Firebase configuration - these are expected to be provided by the host page/environment.
// If not provided, we pass null to initFirebase which will return a local fallback.
let firebaseConfig = null;
if (typeof __firebase_config !== 'undefined') {
    try { firebaseConfig = JSON.parse(__firebase_config); } catch (err) { console.error('Failed to parse __firebase_config:', err); }
}
const appId = (typeof __app_id !== 'undefined') ? __app_id : 'local';

// Initialize Firebase services (or fallback local store if config is null)
// initFirebase is async (may dynamically load SDK). Use top-level await so
// the rest of the module runs after initialization.
const { app, auth, db } = await initFirebase(firebaseConfig);

// Global variables
let currentUserId = null;
let currentGroupId = null;
let currentGroupData = null;

function showView(viewToShow) {
    const views = ['loading-view', 'auth-view', 'group-view', 'tracker-view'];
    views.forEach(viewId => {
        const el = document.getElementById(viewId);
        if (el) el.classList.add('hidden');
    });
    const visible = document.getElementById(viewToShow);
    if (visible) visible.classList.remove('hidden');
}

// Initialize authentication
async function initializeAuth() {
    showView('loading-view');
    try {
        if (typeof __initial_auth_token !== 'undefined') {
            await signInWithCustomToken(auth, __initial_auth_token);
        } else {
            await signInAnonymously(auth);
        }
    } catch (error) {
        console.error('Auth initialization failed:', error);
        await signInAnonymously(auth);
    }
}

initializeAuth();

function setupGroupListener(userId) {
    const groupsCollectionPath = `/artifacts/${appId}/public/data/expenseGroups`;
    const groupsRef = collection(db, groupsCollectionPath);
    const q = query(groupsRef, where('members', 'array-contains', userId));

    onSnapshot(q, (snapshot) => {
        if (snapshot.empty) {
            showView('group-view');
        } else {
            const firstGroup = snapshot.docs[0];
            currentGroupId = firstGroup.id;
            currentGroupData = firstGroup.data();

            document.getElementById('group-name-display').textContent = currentGroupData.groupName;
            document.getElementById('group-id-display').textContent = currentGroupId;

            checkAdminStatus(currentGroupData.adminId);
            setupTransactionsListener(currentGroupId);
            showView('tracker-view');
        }
    });
}

// Logout button
const logoutButton = document.getElementById('logout-button');
if (logoutButton) {
    logoutButton.addEventListener('click', async () => {
        try {
            await signOut(auth);
        } catch (error) {
            console.error('Error signing out:', error);
        }
    });
}

function checkAdminStatus(adminId) {
    const adminControls = document.getElementById('admin-controls');
    if (!adminControls) return;
    if (adminId === currentUserId) {
        adminControls.classList.remove('hidden');
    } else {
        adminControls.classList.add('hidden');
    }
}

function setupTransactionsListener(groupId) {
    const transactionsPath = `/artifacts/${appId}/public/data/expenseGroups/${groupId}/transactions`;
    const transactionsRef = collection(db, transactionsPath);

    onSnapshot(transactionsRef, (snapshot) => {
        renderTransactions(snapshot.docs);
    });
}

function renderTransactions(docs) {
    const transactionsList = document.getElementById('transactions-list');
    if (!transactionsList) return;
    transactionsList.innerHTML = '';

    let totalIncome = 0;
    let totalExpense = 0;
    const isAdmin = currentUserId === (currentGroupData && currentGroupData.adminId);

    docs.forEach(docSnap => {
        const transaction = docSnap.data();
        const amount = parseFloat(transaction.amount) || 0;

        if (transaction.type === 'income') {
            totalIncome += amount;
        } else if (transaction.type === 'expense') {
            totalExpense += amount;
        }

        const row = document.createElement('tr');
        row.className = 'hover:bg-gray-50';

        const date = transaction.timestamp ? new Date(transaction.timestamp.seconds * 1000).toLocaleDateString() : 'N/A';

        let deleteButton = '';
        if (isAdmin) {
            deleteButton = `<button class="delete-btn bg-red-500 text-white px-2 py-1 rounded text-sm hover:bg-red-600" data-id="${docSnap.id}">DELETE</button>`;
        }

        row.innerHTML = `
            <td class="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900">${transaction.description || 'N/A'}</td>
            <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                <span class="px-2 py-1 text-xs font-semibold rounded-full ${transaction.type === 'income' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}">
                    ${transaction.type || 'N/A'}
                </span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-900">$${amount.toFixed(2)}</td>
            <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-500">${date}</td>
            <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-500">${deleteButton}</td>
        `;

        transactionsList.appendChild(row);
    });

    const balance = totalIncome - totalExpense;
    const incomeEl = document.getElementById('income-total');
    const expenseEl = document.getElementById('expense-total');
    const balanceEl = document.getElementById('balance-total');
    if (incomeEl) incomeEl.textContent = `$${totalIncome.toFixed(2)}`;
    if (expenseEl) expenseEl.textContent = `$${totalExpense.toFixed(2)}`;
    if (balanceEl) balanceEl.textContent = `$${balance.toFixed(2)}`;

    if (balanceEl) {
        if (balance >= 0) {
            balanceEl.className = 'text-2xl font-bold text-green-600';
        } else {
            balanceEl.className = 'text-2xl font-bold text-red-600';
        }
    }
}

// Auth state listener
onAuthStateChanged(auth, (user) => {
    if (user) {
        currentUserId = user.uid;
        console.log('User logged in:', currentUserId);
        setupGroupListener(user.uid);
    } else {
        currentUserId = null;
        showView('auth-view');
    }
});

// Login
const loginForm = document.getElementById('login-form');
if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = e.target.querySelector('input[type="email"]').value;
        const password = e.target.querySelector('input[type="password"]').value;

        try {
            await signInWithEmailAndPassword(auth, email, password);
            const err = document.getElementById('auth-error'); if (err) err.classList.add('hidden');
        } catch (error) {
            const err = document.getElementById('auth-error'); if (err) { err.textContent = error.message; err.classList.remove('hidden'); }
        }
    });
}

// Signup
const signupForm = document.getElementById('signup-form');
if (signupForm) {
    signupForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = e.target.querySelector('input[type="email"]').value;
        const password = e.target.querySelector('input[type="password"]').value;

        try {
            await createUserWithEmailAndPassword(auth, email, password);
            const err = document.getElementById('auth-error'); if (err) err.classList.add('hidden');
        } catch (error) {
            const err = document.getElementById('auth-error'); if (err) { err.textContent = error.message; err.classList.remove('hidden'); }
        }
    });
}

// Create group
const createGroupForm = document.getElementById('create-group-form');
if (createGroupForm) {
    createGroupForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const groupName = e.target.querySelector('input[type="text"]').value;
        const groupsCollectionPath = `/artifacts/${appId}/public/data/expenseGroups`;

        try {
            await addDoc(collection(db, groupsCollectionPath), {
                groupName: groupName,
                adminId: currentUserId,
                members: [currentUserId]
            });
        } catch (error) {
            console.error('Error creating group:', error);
        }
    });
}

// Join group
const joinGroupForm = document.getElementById('join-group-form');
if (joinGroupForm) {
    joinGroupForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const groupId = e.target.querySelector('input[type="text"]').value;
        const groupsCollectionPath = `/artifacts/${appId}/public/data/expenseGroups`;

        try {
            const groupRef = doc(db, groupsCollectionPath, groupId);
            await updateDoc(groupRef, {
                members: arrayUnion(currentUserId)
            });
        } catch (error) {
            console.error('Error joining group:', error);
        }
    });
}

// Transaction form
const transactionForm = document.getElementById('transaction-form');
if (transactionForm) {
    transactionForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const description = e.target.querySelector('input[type="text"]').value;
        const amount = parseFloat(e.target.querySelector('input[type="number"]').value);
        const typeEl = e.target.querySelector('input[name="type"]:checked');
        const type = typeEl ? typeEl.value : 'expense';

        const transactionsPath = `/artifacts/${appId}/public/data/expenseGroups/${currentGroupId}/transactions`;

        try {
            await addDoc(collection(db, transactionsPath), {
                description: description,
                amount: amount,
                type: type,
                timestamp: new Date()
            });
            e.target.reset();
        } catch (error) {
            console.error('Error adding transaction:', error);
        }
    });
}

// Delete transaction (event delegation)
const transactionsList = document.getElementById('transactions-list');
if (transactionsList) {
    transactionsList.addEventListener('click', async (e) => {
        if (e.target.classList.contains('delete-btn')) {
            const transactionId = e.target.getAttribute('data-id');
            const transactionsPath = `/artifacts/${appId}/public/data/expenseGroups/${currentGroupId}/transactions`;

            try {
                const transactionRef = doc(db, transactionsPath, transactionId);
                await deleteDoc(transactionRef);
            } catch (error) {
                console.error('Error deleting transaction:', error);
            }
        }
    });
}

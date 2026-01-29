// Auth state management
let currentUser = null;

// Check if user is logged in
async function checkAuth() {
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session) {
            currentUser = session.user;
            updateAuthUI(true);
            return true;
        } else {
            updateAuthUI(false);
            // Only redirect if not on login page
            if (!window.location.pathname.endsWith('login.html')) {
                window.location.href = 'login.html';
            }
            return false;
        }
    } catch (error) {
        console.error('Auth check error:', error);
        updateAuthUI(false);
        return false;
    }
}

// Update UI based on auth state
function updateAuthUI(isLoggedIn) {
    const userSection = document.querySelector('.user-section');
    const loginLink = document.getElementById('loginLink');
    const logoutBtn = document.getElementById('logoutBtn');
    const userEmail = document.getElementById('userEmail');

    if (!userSection) return; // Exit if elements not found

    if (isLoggedIn && currentUser) {
        // User is logged in
        userSection.style.display = 'flex';
        if (loginLink) loginLink.style.display = 'none';
        if (logoutBtn) logoutBtn.style.display = 'block';
        if (userEmail) userEmail.textContent = currentUser.email || 'Пользователь';
    } else {
        // User is not logged in
        userSection.style.display = 'flex';
        if (loginLink) loginLink.style.display = 'block';
        if (logoutBtn) logoutBtn.style.display = 'none';
        if (userEmail) userEmail.textContent = '';
    }
}

// Handle login with email/password
async function handleLogin(email, password) {
    try {
        const { data, error } = await supabase.auth.signInWithPassword({
            email: email,
            password: password,
        });

        if (error) throw error;
        
        currentUser = data.user;
        updateAuthUI(true);
        return { success: true, user: data.user };
    } catch (error) {
        console.error('Login error:', error);
        return { success: false, message: error.message };
    }
}

// Handle registration with email/password
async function handleRegistration(email, password) {
    try {
        const { data, error } = await supabase.auth.signUp({
            email: email,
            password: password,
        });

        if (error) throw error;
        
        return { 
            success: true, 
            message: 'Регистрация успешна! Пожалуйста, проверьте вашу почту для подтверждения.',
            user: data.user
        };
    } catch (error) {
        console.error('Registration error:', error);
        return { 
            success: false, 
            message: error.message || 'Ошибка при регистрации' 
        };
    }
}

// Handle logout
async function handleLogout() {
    try {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
        
        currentUser = null;
        updateAuthUI(false);
        window.location.href = 'login.html';
    } catch (error) {
        console.error('Logout error:', error);
        alert('Ошибка при выходе из системы');
    }
}

// Initialize auth when DOM is loaded
document.addEventListener('DOMContentLoaded', async () => {
    // Check auth state
    await checkAuth();

    // Add event listeners for logout button
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', handleLogout);
    }

    // Setup login/register forms if on login page
    if (window.location.pathname.endsWith('login.html')) {
        const loginForm = document.getElementById('loginForm');
        const registerForm = document.getElementById('registerForm');
        const showRegisterLink = document.getElementById('showRegister');
        const showLoginLink = document.getElementById('showLogin');

        // Toggle between login and register forms
        if (showRegisterLink) {
            showRegisterLink.addEventListener('click', (e) => {
                e.preventDefault();
                loginForm.style.display = 'none';
                registerForm.style.display = 'block';
            });
        }

        if (showLoginLink) {
            showLoginLink.addEventListener('click', (e) => {
                e.preventDefault();
                registerForm.style.display = 'none';
                loginForm.style.display = 'block';
            });
        }

        // Handle login form submission
        if (loginForm) {
            loginForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const email = document.getElementById('loginEmail').value.trim();
                const password = document.getElementById('loginPassword').value;
                
                const result = await handleLogin(email, password);
                if (result.success) {
                    window.location.href = 'index.html';
                } else {
                    alert(result.message || 'Ошибка входа');
                }
            });
        }

        // Handle registration form submission
        if (registerForm) {
            registerForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const email = document.getElementById('registerEmail').value.trim();
                const password = document.getElementById('registerPassword').value;
                
                if (password.length < 6) {
                    alert('Пароль должен содержать минимум 6 символов');
                    return;
                }
                
                const result = await handleRegistration(email, password);
                alert(result.message || (result.success ? 'Регистрация успешна!' : 'Ошибка регистрации'));
                
                if (result.success) {
                    registerForm.reset();
                    registerForm.style.display = 'none';
                    loginForm.style.display = 'block';
                }
            });
        }
    }
});

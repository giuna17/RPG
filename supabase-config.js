const SUPABASE_URL = 'https://mvksgcwmucbyivjxbueb.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im12a3NnY3dtdWNieWl2anhidWViIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzAzMzcxMzAsImV4cCI6MjA4NTkxMzEzMH0.L488W5Y1ZvFQgG2OvKMLZbIM_X6dqzJtgDdlZbK6ElA';

// Создаем клиент под именем sb, чтобы не мешать глобальному supabase
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
window.sb = sb; 

window.authAPI = {
    async signUp(email, password) {
        const { data, error } = await window.sb.auth.signUp({ 
            email, 
            password,
            options: { emailRedirectTo: window.location.origin + '/index.html' }
        });
        return { success: !error, data, message: error?.message };
    },
    async signIn(email, password) {
        const { data, error } = await window.sb.auth.signInWithPassword({ email, password });
        return { success: !error, data, message: error?.message };
    },
    async signOut() {
        const { error } = await window.sb.auth.signOut();
        return { success: !error, message: error?.message };
    },
    async getSession() {
        try {
            console.log('Checking session...');
            const { data } = await window.sb.auth.getSession();
            console.log('Session data:', data);
            return { success: !!data.session, session: data.session };
        } catch (error) {
            console.error('Session check error:', error);
            return { success: false, session: null };
        }
    }
};

window.userAPI = {
    async saveUserData(userId, appState) {
        // Подгоняем под структуру твоей новой таблицы
        const { error } = await window.sb.from('user_data').upsert({ 
            user_id: userId, 
            points_balance: appState.totalPoints || 0,
            daily_tasks: appState.history || [],
            settings: appState.adminMultipliers || {},
            updated_at: new Date() 
        });
        if (error) console.error('Ошибка сохранения:', error);
    }
};

console.log('✅ Конфиг загружен, window.sb готов');
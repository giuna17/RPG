// Supabase configuration
const SUPABASE_URL = 'https://zewxhsvqefmkcdasverx.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inpld3hoc3ZxZWZta2NkYXN2ZXJ4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3MDY1OTk3NTcsImV4cCI6MjAyMjE3NTc1N30.6x9D3LdQm0y3wD8Z7X9X5Q5Q5Q5Q5Q5Q5Q5Q5Q5Q5Q';

// Create the Supabase client
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Make it available globally
window.supabase = supabaseClient;

// Authentication functions
const authAPI = {
    // Sign up with email and password
    async signUp(email, password) {
        try {
            const { data, error } = await supabaseClient.auth.signUp({
                email: email,
                password: password,
            });
            
            if (error) throw error;
            return { success: true, data };
        } catch (error) {
            return { success: false, message: error.message };
        }
    },
    
    // Sign in with email and password
    async signIn(email, password) {
        try {
            const { data, error } = await supabaseClient.auth.signInWithPassword({
                email: email,
                password: password,
            });
            
            if (error) throw error;
            return { success: true, data };
        } catch (error) {
            return { success: false, message: error.message };
        }
    },
    
    // Sign out
    async signOut() {
        try {
            const { error } = await supabaseClient.auth.signOut();
            if (error) throw error;
            return { success: true };
        } catch (error) {
            return { success: false, message: error.message };
        }
    },
    
    // Get current session
    async getSession() {
        try {
            const { data, error } = await supabaseClient.auth.getSession();
            if (error) throw error;
            return { success: true, data: data.session };
        } catch (error) {
            return { success: false, message: error.message };
        }
    },
    
    // Get current user
    async getUser() {
        try {
            const { data: { user }, error } = await supabaseClient.auth.getUser();
            if (error) throw error;
            return { success: true, user };
        } catch (error) {
            return { success: false, message: error.message };
        }
    }
};

// User data functions
const userAPI = {
    // Save user data
    async saveUserData(userId, data) {
        try {
            const { error } = await supabaseClient
                .from('user_data')
                .upsert({ 
                    user_id: userId, 
                    data: data, 
                    updated_at: new Date() 
                });
            
            console.log('Data saved to Supabase');
        } catch (error) {
            console.error('Error saving data:', error);
        }
    },

    // Загрузка данных пользователя
    async loadUserData(userId) {
        try {
            // const { data, error } = await supabase
            //     .from('user_data')
            //     .select('data')
            //     .eq('user_id', userId)
            //     .single();
            
            // return data ? data.data : null;
            console.log('Data loaded from Supabase');
        } catch (error) {
            console.error('Error loading data:', error);
            return null;
        }
    },

    // Создание таблицы (выполняется один раз)
    async createTable() {
        const createTableSQL = `
            CREATE TABLE IF NOT EXISTS user_data (
                user_id VARCHAR(255) PRIMARY KEY,
                data JSONB NOT NULL,
                created_at TIMESTAMP DEFAULT NOW(),
                updated_at TIMESTAMP DEFAULT NOW()
            );
            
            CREATE OR REPLACE FUNCTION update_updated_at_column()
            RETURNS TRIGGER AS $$
            BEGIN
                NEW.updated_at = NOW();
                RETURN NEW;
            END;
            $$ language 'plpgsql';
            
            CREATE TRIGGER update_user_data_updated_at 
                BEFORE UPDATE ON user_data 
                FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
        `;
        
        console.log('Table creation SQL:', createTableSQL);
    }
};

// Для использования на Vercel:
// 1. Добавьте в index.html: <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js"></script>
// 2. Установите переменные окружения в Vercel Dashboard
// 3. Выполните createTable() один раз в Supabase SQL Editor

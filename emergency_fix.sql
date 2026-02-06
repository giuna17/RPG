-- СРОЧНОЕ ВОССТАНОВЛЕНИЕ RLS ПОЛИТИК
-- Выполни этот SQL немедленно!

-- 1. Включаем RLS для таблицы user_data
ALTER TABLE user_data ENABLE ROW LEVEL SECURITY;

-- 2. Создаем политики для пользователей
CREATE POLICY "Users can view own user data" ON user_data
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own user data" ON user_data
    FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own user data" ON user_data
    FOR UPDATE USING (auth.uid() = user_id);

-- 3. Создаем политики для админа
CREATE POLICY "Admins can view all user data" ON user_data
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM auth.users 
            WHERE auth.users.id = auth.uid() 
            AND auth.users.email = 'pep6@list.ru'
        )
    );

CREATE POLICY "Admins can update all user data" ON user_data
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM auth.users 
            WHERE auth.users.id = auth.uid() 
            AND auth.users.email = 'pep6@list.ru'
        )
    );

-- 4. Добавляем поля токенов если их нет
ALTER TABLE user_data ADD COLUMN IF NOT EXISTS point_roll_tokens INTEGER DEFAULT 0;
ALTER TABLE user_data ADD COLUMN IF NOT EXISTS xp_roll_tokens INTEGER DEFAULT 0;
ALTER TABLE user_data ADD COLUMN IF NOT EXISTS last_point_token_date TIMESTAMP;
ALTER TABLE user_data ADD COLUMN IF NOT EXISTS last_xp_token_date TIMESTAMP;

-- 5. Проверяем что все работает
SELECT 
    column_name, 
    data_type, 
    column_default
FROM information_schema.columns 
WHERE table_name = 'user_data' 
AND column_name IN ('point_roll_tokens', 'xp_roll_tokens', 'last_point_token_date', 'last_xp_token_date')
ORDER BY column_name;

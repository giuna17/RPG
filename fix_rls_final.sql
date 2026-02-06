-- ФИНАЛЬНОЕ ИСПРАВЛЕНИЕ RLS ПОЛИТИК
-- Проблема: политики используют 'users' вместо 'auth.users'

-- 1. Удаляем все старые политики
DROP POLICY IF EXISTS "Users can view own user data" ON user_data;
DROP POLICY IF EXISTS "Users can insert own user data" ON user_data;
DROP POLICY IF EXISTS "Users can update own user data" ON user_data;
DROP POLICY IF EXISTS "Admins can view all user data" ON user_data;
DROP POLICY IF EXISTS "Admins can update all user data" ON user_data;

-- 2. Создаем правильные политики для пользователей
CREATE POLICY "Users can view own user data" ON user_data
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own user data" ON user_data
    FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own user data" ON user_data
    FOR UPDATE USING (auth.uid() = user_id);

-- 3. Создаем правильные политики для админа (без auth.users)
CREATE POLICY "Admins can view all user data" ON user_data
    FOR SELECT USING (
        auth.jwt() ->> 'email' = 'pep6@list.ru'
    );

CREATE POLICY "Admins can update all user data" ON user_data
    FOR UPDATE USING (
        auth.jwt() ->> 'email' = 'pep6@list.ru'
    );

-- 4. Проверяем что RLS включен
ALTER TABLE user_data ENABLE ROW LEVEL SECURITY;

-- 5. Проверяем результат
SELECT schemaname, tablename, rowsecurity 
FROM pg_tables 
WHERE tablename = 'user_data';

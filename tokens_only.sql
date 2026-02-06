-- =========================
-- TOKEN FIELDS FOR SPIN WHEELS
-- =========================
-- Этот SQL добавляет только поля токенов, не затрагивая существующую структуру

-- 1) Добавляем поля токенов в user_data если их еще нет
DO $$
BEGIN
    -- Проверяем и добавляем pointRollTokens если нет
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'user_data' 
        AND column_name = 'point_roll_tokens'
    ) THEN
        EXECUTE 'ALTER TABLE user_data ADD COLUMN point_roll_tokens INTEGER DEFAULT 0';
    END IF;

    -- Проверяем и добавляем xpRollTokens если нет
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'user_data' 
        AND column_name = 'xp_roll_tokens'
    ) THEN
        EXECUTE 'ALTER TABLE user_data ADD COLUMN xp_roll_tokens INTEGER DEFAULT 0';
    END IF;

    -- Проверяем и добавляем lastPointTokenDate если нет
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'user_data' 
        AND column_name = 'last_point_token_date'
    ) THEN
        EXECUTE 'ALTER TABLE user_data ADD COLUMN last_point_token_date TIMESTAMP';
    END IF;

    -- Проверяем и добавляем lastXpTokenDate если нет
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'user_data' 
        AND column_name = 'last_xp_token_date'
    ) THEN
        EXECUTE 'ALTER TABLE user_data ADD COLUMN last_xp_token_date TIMESTAMP';
    END IF;
END $$;

-- 2) Обновляем существующие RLS политики чтобы включить новые поля
-- (если политики уже существуют, они будут пересозданы с доступом к токенам)

-- Сначала удаляем старые политики если они существуют
DROP POLICY IF EXISTS "Users can view own user data" ON user_data;
DROP POLICY IF EXISTS "Users can insert own user data" ON user_data;
DROP POLICY IF EXISTS "Users can update own user data" ON user_data;
DROP POLICY IF EXISTS "Admins can view all user data" ON user_data;
DROP POLICY IF EXISTS "Admins can update all user data" ON user_data;

-- 3) Создаем политики с доступом к токенам
CREATE POLICY "Users can view own user data" ON user_data
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own user data" ON user_data
    FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own user data" ON user_data
    FOR UPDATE USING (auth.uid() = user_id);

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

-- 4) Проверяем что поля добавились
SELECT 
    column_name, 
    data_type, 
    column_default
FROM information_schema.columns 
WHERE table_name = 'user_data' 
AND column_name IN ('point_roll_tokens', 'xp_roll_tokens', 'last_point_token_date', 'last_xp_token_date')
ORDER BY column_name;

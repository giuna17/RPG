-- Минимальный SQL только для добавления полей токенов
-- Выполняй только этот код, ничего больше

-- Добавляем поля токенов в user_data
ALTER TABLE user_data ADD COLUMN IF NOT EXISTS point_roll_tokens INTEGER DEFAULT 0;
ALTER TABLE user_data ADD COLUMN IF NOT EXISTS xp_roll_tokens INTEGER DEFAULT 0;
ALTER TABLE user_data ADD COLUMN IF NOT EXISTS last_point_token_date TIMESTAMP;
ALTER TABLE user_data ADD COLUMN IF NOT EXISTS last_xp_token_date TIMESTAMP;

-- Проверяем что поля добавились
SELECT 
    column_name, 
    data_type, 
    column_default
FROM information_schema.columns 
WHERE table_name = 'user_data' 
AND column_name IN ('point_roll_tokens', 'xp_roll_tokens', 'last_point_token_date', 'last_xp_token_date')
ORDER BY column_name;

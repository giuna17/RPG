-- Выполните этот SQL в Supabase SQL Editor один раз

-- Создание таблицы для данных пользователей
CREATE TABLE IF NOT EXISTS user_data (
    user_id UUID PRIMARY KEY,
    data JSONB NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Функция для автоматического обновления поля updated_at
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Триггер для автоматического обновления updated_at
CREATE TRIGGER update_user_data_updated_at 
    BEFORE UPDATE ON user_data 
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Включаем Row Level Security (RLS)
ALTER TABLE user_data ENABLE ROW LEVEL SECURITY;

-- Политики безопасности - пользователи могут работать только со своими данными
CREATE POLICY "Users can view own data" ON user_data
    FOR SELECT USING (auth.uid()::text = user_id::text);
    
CREATE POLICY "Users can update own data" ON user_data
    FOR UPDATE USING (auth.uid()::text = user_id::text);
    
CREATE POLICY "Users can insert own data" ON user_data
    FOR INSERT WITH CHECK (auth.uid()::text = user_id::text);

-- Индекс для быстрого поиска по user_id
CREATE INDEX IF NOT EXISTS idx_user_data_user_id ON user_data(user_id);

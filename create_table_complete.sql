-- Выполните этот SQL в Supabase SQL Editor один раз

-- 1. Create the user_data table with proper RLS and relationships
CREATE TABLE IF NOT EXISTS user_data (
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    points_balance INTEGER NOT NULL DEFAULT 0,
    daily_tasks JSONB DEFAULT '[]'::jsonb,
    purchase_history JSONB DEFAULT '[]'::jsonb,
    settings JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    PRIMARY KEY (user_id)
);

-- 2. Create a function to update the updated_at column
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

-- 3. Create a trigger to automatically update the updated_at column
CREATE OR REPLACE TRIGGER update_user_data_updated_at 
BEFORE UPDATE ON user_data 
FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- 4. Enable Row Level Security
ALTER TABLE user_data ENABLE ROW LEVEL SECURITY;

-- 5. Drop existing policies and create new RLS policies
DROP POLICY IF EXISTS "Users can view their own data" ON user_data;
DROP POLICY IF EXISTS "Users can update their own data" ON user_data;
DROP POLICY IF EXISTS "Users can insert their own data" ON user_data;

-- Users can view only their own data
CREATE POLICY "Users can view their own data" 
ON user_data FOR SELECT 
USING (auth.uid() = user_id);

-- Users can update only their own data
CREATE POLICY "Users can update their own data"
ON user_data FOR UPDATE
USING (auth.uid() = user_id);

-- Users can insert only their own data
CREATE POLICY "Users can insert their own data"
ON user_data FOR INSERT
WITH CHECK (auth.uid() = user_id);

-- 6. Create indexes for better performance
CREATE INDEX IF NOT EXISTS idx_user_data_user_id ON user_data(user_id);
CREATE INDEX IF NOT EXISTS idx_user_data_updated_at ON user_data(updated_at);

-- 7. Create a function to handle new user signups
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO user_data (user_id, points_balance, settings)
    VALUES (NEW.id, 0, '{"theme": "light", "notifications": true}');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 8. Create a trigger to create user data when a new user signs up
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION handle_new_user();

-- 9. Create a function to get the current user's data
CREATE OR REPLACE FUNCTION get_my_data()
RETURNS JSONB AS $$
DECLARE
    result JSONB;
BEGIN
    SELECT to_jsonb(user_data.*) INTO result
    FROM user_data
    WHERE user_id = auth.uid();
    
    RETURN result;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 10. Grant necessary permissions
GRANT ALL ON user_data TO authenticated;
GRANT EXECUTE ON FUNCTION get_my_data() TO authenticated;

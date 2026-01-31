-- Выполните этот SQL в Supabase SQL Editor для добавления RPG-системы

-- 1. Добавляем RPG-поля в существующую таблицу user_data
ALTER TABLE user_data 
ADD COLUMN IF NOT EXISTS total_xp INTEGER DEFAULT 0,
ADD COLUMN IF NOT EXISTS level INTEGER DEFAULT 1,
ADD COLUMN IF NOT EXISTS achievements JSONB DEFAULT '[]'::jsonb;

-- 2. Создаем индексы для новых полей
CREATE INDEX IF NOT EXISTS idx_user_data_level ON user_data(level);
CREATE INDEX IF NOT EXISTS idx_user_data_total_xp ON user_data(total_xp);

-- 3. Создаем функцию для расчета XP для следующего уровня
CREATE OR REPLACE FUNCTION get_xp_for_level(target_level INTEGER)
RETURNS INTEGER AS $$
DECLARE
    base_xp INTEGER := 100;
    result INTEGER;
BEGIN
    -- Формула: каждый следующий уровень требует на 20% больше XP
    -- Level 1: 100 XP
    -- Level 2: 120 XP (100 * 1.2)
    -- Level 3: 144 XP (120 * 1.2)
    -- и т.д.
    
    IF target_level <= 1 THEN
        RETURN base_xp;
    END IF;
    
    result := base_xp * POWER(1.2, target_level - 1);
    RETURN FLOOR(result);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- 4. Создаем функцию для получения текущего прогресса уровня
CREATE OR REPLACE FUNCTION get_level_progress(current_total_xp INTEGER)
RETURNS JSONB AS $$
DECLARE
    current_level INTEGER := 1;
    next_level_xp INTEGER;
    current_level_xp INTEGER := 0;
    progress_xp INTEGER;
    remaining_xp INTEGER;
    progress_percent NUMERIC;
BEGIN
    -- Находим текущий уровень
    WHILE get_xp_for_level(current_level + 1) <= current_total_xp LOOP
        current_level := current_level + 1;
    END LOOP;
    
    -- Рассчитываем XP для текущего и следующего уровня
    IF current_level = 1 THEN
        current_level_xp := 0;
    ELSE
        current_level_xp := get_xp_for_level(current_level - 1);
    END IF;
    
    next_level_xp := get_xp_for_level(current_level);
    
    -- Рассчитываем прогресс
    progress_xp := current_total_xp - current_level_xp;
    remaining_xp := next_level_xp - current_total_xp;
    progress_percent := (progress_xp::NUMERIC / (next_level_xp - current_level_xp)::NUMERIC) * 100;
    
    RETURN jsonb_build_object(
        'current_level', current_level,
        'current_xp', current_total_xp,
        'current_level_xp', current_level_xp,
        'next_level_xp', next_level_xp,
        'progress_xp', progress_xp,
        'remaining_xp', remaining_xp,
        'progress_percent', ROUND(progress_percent, 2)
    );
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- 5. Создаем функцию для добавления XP и проверки уровня
CREATE OR REPLACE FUNCTION add_user_xp(user_id_param UUID, xp_amount INTEGER)
RETURNS JSONB AS $$
DECLARE
    current_data RECORD;
    new_level INTEGER;
    old_level INTEGER;
    level_up BOOLEAN := FALSE;
BEGIN
    -- Получаем текущие данные пользователя
    SELECT * INTO current_data 
    FROM user_data 
    WHERE user_id = user_id_param;
    
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'User not found');
    END IF;
    
    old_level := COALESCE(current_data.level, 1);
    
    -- Добавляем XP
    UPDATE user_data 
    SET 
        total_xp = COALESCE(total_xp, 0) + xp_amount,
        level = (
            SELECT CASE 
                WHEN total_xp + xp_amount >= get_xp_for_level(COALESCE(level, 1) + 1) 
                THEN (
                    SELECT MAX(lvl) 
                    FROM generate_series(1, 100) lvl 
                    WHERE get_xp_for_level(lvl) <= total_xp + xp_amount
                )
                ELSE COALESCE(level, 1)
            END
        )
    WHERE user_id = user_id_param;
    
    -- Проверяем, был ли level up
    SELECT level INTO new_level 
    FROM user_data 
    WHERE user_id = user_id_param;
    
    level_up := new_level > old_level;
    
    RETURN jsonb_build_object(
        'success', true,
        'xp_added', xp_amount,
        'total_xp', COALESCE(current_data.total_xp, 0) + xp_amount,
        'old_level', old_level,
        'new_level', new_level,
        'level_up', level_up,
        'level_progress', get_level_progress(COALESCE(current_data.total_xp, 0) + xp_amount)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 6. Создаем функцию для добавления достижения
CREATE OR REPLACE FUNCTION add_achievement(user_id_param UUID, achievement_id TEXT, achievement_name TEXT, achievement_description TEXT, achievement_icon TEXT)
RETURNS JSONB AS $$
DECLARE
    current_achievements JSONB;
    new_achievement JSONB;
    achievement_exists BOOLEAN := FALSE;
BEGIN
    -- Получаем текущие достижения
    SELECT COALESCE(achievements, '[]'::jsonb) INTO current_achievements
    FROM user_data 
    WHERE user_id = user_id_param;
    
    -- Проверяем, есть ли уже такое достижение
    achievement_exists := EXISTS (
        SELECT 1 
        FROM jsonb_array_elements(current_achievements) elem 
        WHERE elem->>'id' = achievement_id
    );
    
    IF achievement_exists THEN
        RETURN jsonb_build_object('success', false, 'error', 'Achievement already exists');
    END IF;
    
    -- Создаем новое достижение
    new_achievement := jsonb_build_object(
        'id', achievement_id,
        'name', achievement_name,
        'description', achievement_description,
        'icon', achievement_icon,
        'unlocked_at', EXTRACT(EPOCH FROM NOW())::BIGINT
    );
    
    -- Добавляем достижение
    UPDATE user_data 
    SET achievements = current_achievements || new_achievement
    WHERE user_id = user_id_param;
    
    RETURN jsonb_build_object(
        'success', true,
        'achievement', new_achievement,
        'total_achievements', jsonb_array_length(current_achievements || new_achievement)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 7. Обновляем функцию handle_new_user для инициализации RPG-полей
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO user_data (user_id, points_balance, settings, total_xp, level, achievements)
    VALUES (NEW.id, 0, '{"theme": "light", "notifications": true}', 0, 1, '[]'::jsonb);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 8. Предопределенные достижения (можно расширить)
-- Эти данные можно использовать в frontend для проверки и разблокировки
CREATE OR REPLACE FUNCTION get_predefined_achievements()
RETURNS JSONB AS $$
BEGIN
    RETURN jsonb_build_array(
        jsonb_build_object(
            'id', 'first_task',
            'name', 'Первые шаги',
            'description', 'Выполните свою первую задачу',
            'icon', '🎯',
            'xp_reward', 50
        ),
        jsonb_build_object(
            'id', 'task_master',
            'name', 'Мастер задач',
            'description', 'Выполните 10 задач',
            'icon', '⭐',
            'xp_reward', 200
        ),
        jsonb_build_object(
            'id', 'level_5',
            'name', 'Опытный игрок',
            'description', 'Достигните 5 уровня',
            'icon', '🏆',
            'xp_reward', 500
        ),
        jsonb_build_object(
            'id', 'x2_collector',
            'name', 'Коллекционер X2',
            'description', 'Используйте X2 бонус 5 раз',
            'icon', '🔥',
            'xp_reward', 300
        ),
        jsonb_build_object(
            'id', 'shopaholic',
            'name', 'Шопоголик',
            'description', 'Сделайте 10 покупок в магазине',
            'icon', '🛍️',
            'xp_reward', 250
        )
    );
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- 9. Обновляем права доступа для новых функций
GRANT EXECUTE ON FUNCTION get_xp_for_level(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION get_level_progress(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION add_user_xp(UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION add_achievement(UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION get_predefined_achievements() TO authenticated;

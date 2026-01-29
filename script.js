// Состояние приложения
let appState = {
    totalPoints: 0,
    history: [],
    savedDays: {},
    adminMultipliers: {},
    currentDate: new Date().toISOString().split('T')[0],
    dailyData: { tasks: {} },
    purchaseHistory: []
};

// Основные данные приложения с категориями
const taskCategories = {
    cleaning: {
        name: "� დასუფთავება",
        icon: "fa-broom",
        tasks: [
            { id: 1, name: "Wash dishes (min 5)", points: 1 }, // Unlimited
            { id: 2, name: "Take out trash (min 3 bags)", points: 2 }, // Unlimited
            { id: 3, name: "Go to shop", points: 2 }, // Unlimited
            { id: 4, name: "Go to dentist", points: 20 }, // Unlimited
            { id: 5, name: "Wash floors", points: 5, maxPerWeek: 5 },
            { id: 6, name: "Sweep floors", points: 3, maxPerWeek: 5 },
            { id: 7, name: "Dust from shelves", points: 3, maxPerWeek: 5 },
            { id: 8, name: "Water all plants", points: 5, maxPerWeek: 2 },
            { id: 9, name: "Clean toilet", points: 5, maxPerWeek: 1 },
            { id: 10, name: "Clean fridge", points: 4.5, maxPerWeek: 1 },
            { id: 11, name: "Wash windows (min 5)", points: 3.5, maxPerWeek: 10 },
            { id: 12, name: "Clean all mirrors", points: 3, maxPerWeek: 3 }
        ]
    },
    personal: {
        name: "🧼 პირადი მოვლა",
        icon: "fa-shower",
        tasks: [
            { id: 13, name: "Take shower", points: 8, maxPerWeek: 3 },
            { id: 14, name: "Drink 1.5L water", points: 1.5, maxPerDay: 1 },
            { id: 15, name: "Cook simple dish", points: 1.5, maxPerDay: 3 },
            { id: 16, name: "Pet carry", points: 1.5, maxPerDay: 2 },
            { id: 17, name: "No internet (1 hr)", points: 1, maxPerDay: 10 },
            { id: 18, name: "Brush teeth", points: 1, maxPerDay: 2 },
            { id: 19, name: "Make coffee", points: 0.5, maxPerDay: 3 },
            { id: 20, name: "Go to hospital", points: 10, maxPer6Months: 1 }
        ]
    }
};

// Получаем все задачи в плоском массиве для совместимости
const tasks = [];
Object.values(taskCategories).forEach(category => {
    tasks.push(...category.tasks);
});

// ТОВАРЫ МАГАЗИНА С ЛИМИТАМИ
const shopItems = [
    { id: 'metro', name: 'Metro', price: 8, limit: '1/week', type: 'weekly', max: 1 },
    { id: 'vr', name: 'VR 20 min', price: 5, limit: '10/day', type: 'daily', max: 10 },
    { id: 'new_game', name: 'New Game', price: 20, limit: 'unlimited', type: 'none' },
    { id: 'red_bull', name: 'Red Bull', price: 20, limit: '1/day', type: 'daily', max: 1 },
    { id: 'movie', name: 'Any movie together', price: 15, limit: '2/week', type: 'weekly', max: 2 },
    { id: 'money_temu', name: '5 GEL на Temu', price: 50, limit: '1/week', type: 'weekly', max: 1 },
    { id: 'meal', name: 'Get meal', price: 10, limit: '2/day', type: 'daily', max: 2 },
    { id: 'day_off', name: 'Day Off', price: 150, limit: 'unlimited', type: 'none' }
];

// --- СИСТЕМА БОНУСОВ X2 ---

// Генерация ежедневного бонуса - ИСПРАВЛЕННАЯ ВЕРСИЯ
function generateDailyBonus() {
    const today = new Date().toISOString().split('T')[0];
    
    // Проверяем, есть ли уже бонус на сегодня
    if (appState.dailyBonusDate === today && appState.dailyBonusId) {
        console.log('Бонус на сегодня уже существует:', appState.dailyBonusId);
        
        // Проверяем, что бонусная задача всё ещё существует и доступна
        const bonusTask = tasks.find(t => t.id === appState.dailyBonusId);
        if (bonusTask) {
            const limitInfo = checkLimits(bonusTask);
            if (limitInfo.canComplete) {
                return; // Всё хорошо, бонус корректен
            }
        }
        
        // Если задача не существует или недоступна - очищаем
        console.log('❌ Старый бонус недействителен, генерируем новый');
        appState.dailyBonusId = null;
        appState.dailyBonusDate = null;
    }
    
    console.log('Генерируем новый бонус на сегодня...');
    
    // Получаем только существующие задачи с лимитами, которые можно выполнить
    const availableTasks = tasks.filter(t => {
        // Исключаем безлимитные задачи
        if (!t.maxPerDay && !t.maxPerWeek && !t.maxPerMonth && !t.maxPer6Months) {
            return false;
        }
        
        // Проверяем, что у задачи еще есть лимит
        const limitInfo = checkLimits(t);
        return limitInfo.canComplete;
    });
    
    if (availableTasks.length === 0) {
        console.log('❌ Нет доступных задач для бонуса!');
        return;
    }
    
    console.log('📋 Доступные задачи для бонуса:');
    availableTasks.forEach(t => {
        console.log(`  ${t.name} (ID: ${t.id}, очки: ${t.points})`);
    });
    
    // Сортируем по очкам (чем меньше очков, тем выше шанс)
    const sortedTasks = [...availableTasks].sort((a, b) => a.points - b.points);
    
    // Кофе (ID: 19) - 50% шанс
    const coffeeTask = tasks.find(t => t.id === 19);
    const random = Math.random();
    console.log('🎲 Случайное число:', random);
    
    let selectedTask;
    
    if (random < 0.5 && coffeeTask && availableTasks.includes(coffeeTask)) {
        // 50% шанс на кофе
        selectedTask = coffeeTask;
        console.log('☕ Выбрана задача: Make coffee (50% шанс)');
    } else {
        // 50% на остальные задачи с весом по убыванию очков
        const otherTasks = sortedTasks.filter(t => t.id !== 19);
        
        if (otherTasks.length > 0) {
            // Чем выше награда, тем меньше шанс (обратный вес)
            const weights = otherTasks.map(t => 1 / t.points);
            const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
            
            let randomWeight = Math.random() * totalWeight;
            let cumulativeWeight = 0;
            
            for (let i = 0; i < otherTasks.length; i++) {
                cumulativeWeight += weights[i];
                if (randomWeight <= cumulativeWeight) {
                    selectedTask = otherTasks[i];
                    break;
                }
            }
            
            // Если по какой-то причине не выбрали, берем последнюю (с наименьшими очками)
            if (!selectedTask) {
                selectedTask = otherTasks[otherTasks.length - 1];
            }
            
            console.log('🎯 Выбрана задача из остальных 50%:', selectedTask.name, `(очки: ${selectedTask.points})`);
        } else {
            selectedTask = coffeeTask || availableTasks[0];
            console.log('🔄 Запасной вариант:', selectedTask.name);
        }
    }
    
    // Сохраняем бонус
    appState.dailyBonusId = selectedTask.id;
    appState.dailyBonusDate = today;
    appState.dailyBonusUses = 0;
    appState.x2ButtonActive = false;
    
    console.log('🔥 X2 Бонус на сегодня:', selectedTask.name, '(ID:', selectedTask.id, ', очки:', selectedTask.points, ')');
    
    // Сохраняем в Supabase
    saveToSupabase();
    
    // Сразу обновляем отображение
    renderDailyTasks();
}

// Проверка бонусного статуса задачи
function getBonusStatus(taskId) {
    console.log('=== Проверка бонусного статуса для задачи', taskId, '===');
    console.log('dailyBonusId:', appState.dailyBonusId);
    console.log('dailyBonusDate:', appState.dailyBonusDate);
    console.log('x2ButtonActive:', appState.x2ButtonActive);
    
    if (appState.dailyBonusId !== taskId || !appState.dailyBonusDate) {
        console.log('Задача не является бонусной или нет даты бонуса');
        return { isBonus: false, remaining: 0, buttonActive: false };
    }
    
    const today = new Date().toISOString().split('T')[0];
    if (appState.dailyBonusDate !== today) {
        console.log('Бонус устарел, дата:', appState.dailyBonusDate, 'сегодня:', today);
        return { isBonus: false, remaining: 0, buttonActive: false };
    }
    
    // Считаем сколько раз уже использовали бонус сегодня
    const todayStart = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    let bonusUsesToday = 0;
    
    appState.history.forEach(entry => {
        if (entry.taskId === taskId && entry.bonus === 'x2') {
            const entryDate = new Date(entry.date);
            if (entryDate >= todayStart && entryDate < new Date(todayStart.getTime() + 24 * 60 * 60 * 1000)) {
                bonusUsesToday++;
            }
        }
    });
    
    const remainingBonus = Math.max(0, 2 - bonusUsesToday); // Ограничение 2 раза в день
    const isBonus = remainingBonus > 0;
    const buttonActive = appState.x2ButtonActive;
    
    console.log('Бонусный статус для задачи', taskId, '- бонус:', isBonus, ', осталось:', remainingBonus, ', кнопка активна:', buttonActive);
    
    return { isBonus, remaining: remainingBonus, buttonActive };
}

// Активация кнопки X2 - ТОЛЬКО ПО КНОПКЕ
function activateX2Button() {
    console.log('=== НАЧАЛО АКТИВАЦИИ X2 ===');
    
    // Если уже активен - выключаем
    if (appState.x2ButtonActive) {
        console.log('X2 уже активен, выключаем...');
        appState.x2ButtonActive = false;
        appState.x2ButtonTaskId = null;
        renderDailyTasks();
        updateX2Button();
        return;
    }
    
    // Проверяем, есть ли бонусная задача на сегодня
    const today = new Date().toISOString().split('T')[0];
    if (!appState.dailyBonusId || appState.dailyBonusDate !== today) {
        console.log('❌ Нет ежедневного бонуса на сегодня!');
        alert('Сначала сгенерируйте ежедневный бонус!');
        return;
    }
    
    // Проверяем, что бонусная задача существует
    const bonusTask = tasks.find(t => t.id === appState.dailyBonusId);
    if (!bonusTask) {
        console.log('❌ Бонусная задача не найдена!');
        alert('Бонусная задача не найдена!');
        return;
    }
    
    // Проверяем, что задача доступна для выполнения
    const limitInfo = checkLimits(bonusTask);
    if (!limitInfo.canComplete) {
        console.log('❌ Бонусная задача недоступна (лимит исчерпан)!');
        alert('Бонусная задача недоступна (лимит исчерпан)!');
        return;
    }
    
    // Активируем X2
    appState.x2ButtonActive = true;
    appState.x2ButtonTaskId = appState.dailyBonusId;
    
    console.log('✅ X2 активирован для задачи ID:', appState.x2ButtonTaskId);
    console.log('✅ X2 активирован для задачи:', bonusTask.name);
    
    // Показываем уведомление
    alert(`🔥 X2 активирован для: ${bonusTask.name}`);
    
    // Обновляем интерфейс
    renderDailyTasks();
    updateX2Button();
}

// Функция для очистки неверного бонуса
window.fixBonus = function() {
    console.log('=== ИСПРАВЛЕНИЕ БОНУСА ===');
    
    // Если бонус выпал на несуществующую задачу - очищаем его
    if (appState.dailyBonusId && !tasks.find(t => t.id === appState.dailyBonusId)) {
        console.log('❌ Неверный бонус ID:', appState.dailyBonusId, '- очищаю...');
        appState.dailyBonusId = null;
        appState.dailyBonusDate = null;
        appState.x2ButtonActive = false;
        appState.x2ButtonTaskId = null;
        
        console.log('✅ Бонус очищен!');
        renderDailyTasks();
        updateX2Button();
    } else {
        console.log('✅ Бонус корректен');
    }
};

// Функция для генерации нового бонуса
window.generateNewBonus = function() {
    console.log('=== ГЕНЕРАЦИЯ НОВОГО БОНУСА ===');
    generateDailyBonus();
};

// Простая тестовая функция
window.testSimple = function() {
    console.log('=== ПРОСТОЙ ТЕСТ ===');
    console.log('dailyBonusId:', appState.dailyBonusId);
    console.log('x2ButtonActive:', appState.x2ButtonActive);
    console.log('x2ButtonTaskId:', appState.x2ButtonTaskId);
    
    // Активируем X2 для первой задачи
    if (tasks.length > 0) {
        const firstTask = tasks[0];
        console.log('Активирую X2 для:', firstTask.name);
        
        appState.x2ButtonActive = true;
        appState.x2ButtonTaskId = firstTask.id;
        
        renderDailyTasks();
        
        console.log('Готово! Теперь X2 должен быть виден на:', firstTask.name);
    }
};

// Тестовая функция для проверки CSS
window.checkCSS = function() {
    console.log('=== ПРОВЕРКА CSS ===');
    const allTasks = document.querySelectorAll('.task-item');
    console.log('Всего задач на странице:', allTasks.length);
    
    allTasks.forEach((task, index) => {
        console.log(`Задача ${index}:`, task.className);
        console.log('- Имя:', task.querySelector('.task-name')?.textContent);
        console.log('- ID:', task.querySelector('.task-complete-btn')?.getAttribute('data-task-id'));
    });
    
    const x2Active = document.querySelectorAll('.x2-active');
    const bonusTask = document.querySelectorAll('.bonus-task');
    
    console.log('Найдено .x2-active элементов:', x2Active.length);
    console.log('Найдено .bonus-task элементов:', bonusTask.length);
};

// Тестовая функция для проверки X2
window.testX2 = function() {
    console.log('=== ТЕСТ X2 ===');
    console.log('dailyBonusId:', appState.dailyBonusId);
    console.log('x2ButtonActive:', appState.x2ButtonActive);
    console.log('x2ButtonTaskId:', appState.x2ButtonTaskId);
    
    // Принудительно активируем X2 для первой задачи
    if (tasks.length > 0) {
        appState.x2ButtonActive = true;
        appState.x2ButtonTaskId = tasks[0].id;
        console.log('Принудительно активирован X2 для задачи:', tasks[0].name, 'ID:', tasks[0].id);
        
        // Перерисовываем
        renderDailyTasks();
        
        console.log('После рендера:');
        console.log('x2ButtonActive:', appState.x2ButtonActive);
        console.log('x2ButtonTaskId:', appState.x2ButtonTaskId);
    }
};

// Деактивация кнопки X2
function deactivateX2Button() {
    appState.x2ButtonActive = false;
    appState.x2ButtonTaskId = null;
    appState.x2ButtonUses = 0;
    
    console.log('Кнопка X2 деактивирована');
    
    // Обновляем интерфейс
    renderDailyTasks();
    saveToSupabase();
}

// Применение X2 к задаче
function applyX2ToTask(taskId) {
    if (!appState.x2ButtonActive || appState.x2ButtonTaskId !== taskId) {
        return 1; // Обычный множитель
    }
    
    const todayStart = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    let bonusUsesToday = 0;
    
    // Считаем сколько раз уже использовали X2 сегодня
    appState.history.forEach(entry => {
        if (entry.taskId === taskId && entry.bonus === 'x2') {
            const entryDate = new Date(entry.date);
            if (entryDate >= todayStart && entryDate < new Date(todayStart.getTime() + 24 * 60 * 60 * 1000)) {
                bonusUsesToday++;
            }
        }
    });
    
    if (bonusUsesToday >= 2) {
        console.log('X2 бонус исчерпан на сегодня для задачи:', taskId);
        return 1; // Обычный множитель
    }
    
    appState.x2ButtonUses++;
    console.log('Применен X2 бонус к задаче', taskId, '(использовано:', appState.x2ButtonUses, '/2)');
    
    return 2; // Удвоенный множитель
}

// Вспомогательная функция для подсчета выполнений
function getExecutionCount(taskId, period) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()); // 00:00 сегодня
    const weekStart = new Date(today);
    weekStart.setDate(today.getDate() - today.getDay() + 1); // Понедельник 00:00
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1); // 1 число месяца 00:00
    const sixMonthsStart = new Date(now.getFullYear(), now.getMonth() - 5, 1); // 6 месяцев назад 1 числа
    
    let count = 0;
    
    console.log('Проверяем лимиты для задачи:', taskId, 'период:', period);
    console.log('Сегодня:', today.toISOString());
    console.log('Начало недели:', weekStart.toISOString());
    console.log('Начало месяца:', monthStart.toISOString());
    console.log('Начало 6 месяцев:', sixMonthsStart.toISOString());
    
    // Считаем из истории (для покупок и старых записей)
    if (appState.history && Array.isArray(appState.history)) {
        appState.history.forEach(entry => {
            if (entry.taskId === taskId && entry.type === 'task') {
                const entryDate = new Date(entry.date);
                
                if (period === 'daily' && entryDate >= today && entryDate < new Date(today.getTime() + 24 * 60 * 60 * 1000)) {
                    count++;
                } else if (period === 'weekly' && entryDate >= weekStart) {
                    count++;
                } else if (period === 'monthly' && entryDate >= monthStart) {
                    count++;
                } else if (period === '6months' && entryDate >= sixMonthsStart) {
                    count++;
                }
            }
        });
    }
    
    // Считаем из dailyData (для текущих выполнений)
    if (appState.dailyData && appState.dailyData.tasks && appState.dailyData.tasks[taskId]) {
        const taskExecution = appState.dailyData.tasks[taskId];
        const executionDate = new Date(taskExecution.timestamp);
        
        // Проверяем соответствует ли выполнение периоду
        let matchesPeriod = false;
        if (period === 'daily' && executionDate >= today && executionDate < new Date(today.getTime() + 24 * 60 * 60 * 1000)) {
            matchesPeriod = true;
        } else if (period === 'weekly' && executionDate >= weekStart) {
            matchesPeriod = true;
        } else if (period === 'monthly' && executionDate >= monthStart) {
            matchesPeriod = true;
        } else if (period === '6months' && executionDate >= sixMonthsStart) {
            matchesPeriod = true;
        }
        
        // Если это не та же запись что уже посчитана в истории, добавляем
        if (matchesPeriod) {
            // Проверяем есть ли уже такая запись в истории
            const existsInHistory = appState.history && appState.history.some(entry => 
                entry.taskId === taskId && 
                entry.type === 'task' && 
                Math.abs(new Date(entry.date).getTime() - executionDate.getTime()) < 1000
            );
            
            if (!existsInHistory) {
                count++;
                console.log('+1 из dailyData для периода:', period, 'всего:', count);
            }
        }
    }
    
    console.log('getExecutionCount для задачи', taskId, 'период:', period, 'результат:', count);
    return count;
}

// Проверка лимитов для задачи
function checkLimits(task) {
    if (!task.maxPerDay && !task.maxPerWeek && !task.maxPerMonth && !task.maxPer6Months) {
        return { canComplete: true, remaining: Infinity, period: 'unlimited' };
    }
    
    let count = 0;
    let period = '';
    let maxCount = 0;
    let remaining = Infinity;
    
    // Проверяем daily лимит
    if (task.maxPerDay) {
        count = getExecutionCount(task.id, 'daily');
        maxCount = task.maxPerDay;
        remaining = maxCount - count;
        period = 'day';
        
        console.log('Задача:', task.id, 'Выполнено сегодня:', count, 'Лимит:', maxCount);
        
        if (remaining <= 0) {
            return { canComplete: false, remaining: 0, period: 'day', currentCount: count, maxCount };
        }
    }
    
    // Проверяем weekly лимит
    if (task.maxPerWeek) {
        count = getExecutionCount(task.id, 'weekly');
        maxCount = task.maxPerWeek;
        remaining = maxCount - count;
        period = 'week';
        
        console.log('Задача:', task.id, 'Выполнено за неделю:', count, 'Лимит:', maxCount);
        
        if (remaining <= 0) {
            return { canComplete: false, remaining: 0, period: 'week', currentCount: count, maxCount };
        }
    }
    
    // Проверяем monthly лимит
    if (task.maxPerMonth) {
        count = getExecutionCount(task.id, 'monthly');
        maxCount = task.maxPerMonth;
        remaining = maxCount - count;
        period = 'month';
        
        console.log('Задача:', task.id, 'Выполнено за месяц:', count, 'Лимит:', maxCount);
        
        if (remaining <= 0) {
            return { canComplete: false, remaining: 0, period: 'month', currentCount: count, maxCount };
        }
    }
    
    // Проверяем 6 months лимит
    if (task.maxPer6Months) {
        count = getExecutionCount(task.id, '6months');
        maxCount = task.maxPer6Months;
        remaining = maxCount - count;
        period = '6months';
        
        console.log('Задача:', task.id, 'Выполнено за 6 месяцев:', count, 'Лимит:', maxCount);
        
        if (remaining <= 0) {
            return { canComplete: false, remaining: 0, period: '6months', currentCount: count, maxCount };
        }
    }
    
    const canComplete = remaining > 0;
    
    return {
        canComplete,
        remaining: Math.max(0, remaining),
        period,
        currentCount: count,
        maxCount
    };
}

// Получение текста о лимите
function getLimitText(limitInfo) {
    if (limitInfo.period === 'unlimited') return 'ულიმიტო';
    if (limitInfo.period === 'day') return `დარჩენილია: ${limitInfo.remaining}/${limitInfo.maxCount} დღეს`;
    if (limitInfo.period === 'week') return `დარჩენილია: ${limitInfo.remaining}/${limitInfo.maxCount} კვირაში`;
    if (limitInfo.period === 'month') return `დარჩენილია: ${limitInfo.remaining}/${limitInfo.maxCount} თვეში`;
    if (limitInfo.period === '6months') return `დარჩენილია: ${limitInfo.remaining}/${limitInfo.maxCount} 6 თვეში`;
    return '';
}

// Проверка лимитов для покупок
function checkPurchaseLimits(item) {
    if (item.type === 'none') {
        return { canBuy: true, remaining: Infinity, period: 'unlimited', maxCount: 0 };
    }
    
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()); // 00:00 сегодня
    const weekStart = new Date(today);
    weekStart.setDate(today.getDate() - today.getDay() + 1); // Понедельник 00:00
    
    let count = 0;
    let period = '';
    let maxCount = item.max || 0; // Устанавливаем maxCount сразу из item.max
    
    console.log('=== Проверка лимитов покупки для:', item.name, '===');
    console.log('Тип:', item.type, 'Макс:', item.max, 'Установленный maxCount:', maxCount);
    console.log('Сегодня:', today.toISOString());
    console.log('Начало недели:', weekStart.toISOString());
    console.log('История существует:', !!appState.history, 'Это массив:', Array.isArray(appState.history));
    
    // Считаем покупки из истории
    if (appState.history && Array.isArray(appState.history)) {
        appState.history.forEach(entry => {
            if (entry.type === 'purchase' && entry.taskName && entry.taskName.includes(item.name)) {
                const entryDate = new Date(entry.date);
                console.log('Найдена покупка:', entry.taskName, 'дата:', entryDate.toISOString());
                
                if (item.type === 'daily' && entryDate >= today && entryDate < new Date(today.getTime() + 24 * 60 * 60 * 1000)) {
                    count++;
                    period = 'day';
                    console.log('+1 для daily лимита покупки, всего:', count);
                } else if (item.type === 'weekly' && entryDate >= weekStart) {
                    count++;
                    period = 'week';
                    console.log('+1 для weekly лимита покупки, всего:', count);
                }
            }
        });
    }
    
    // Если период не определен (нет покупок), устанавливаем его из типа товара
    if (!period && item.type !== 'none') {
        period = item.type === 'daily' ? 'day' : 'week';
        console.log('Период не определен, устанавливаем из типа товара:', period);
    }
    
    const remaining = maxCount - count;
    const canBuy = remaining > 0;
    
    console.log('Итоговый счет покупок за период:', period, '=', count);
    console.log('Осталось покупок:', remaining, '(maxCount:', maxCount, '- count:', count, ')');
    console.log('Можно купить:', canBuy);
    
    return {
        canBuy,
        remaining: Math.max(0, remaining),
        period,
        currentCount: count,
        maxCount
    };
}

// Получение текста о лимите покупок
function getPurchaseLimitText(limitInfo) {
    if (limitInfo.period === 'unlimited') return 'Безлимитно';
    if (limitInfo.period === 'day') return `Осталось: ${limitInfo.remaining}/${limitInfo.maxCount} сегодня`;
    if (limitInfo.period === 'week') return `Осталось: ${limitInfo.remaining}/${limitInfo.maxCount} на неделе`;
    return '';
}

// Сохранение в облако
async function saveToSupabase() {
    const { success, session } = await window.authAPI.getSession();
    if (!success || !session) return;

    const userId = session.user.id;
    
    // Округляем баланс до целого числа перед сохранением
    const pointsBalance = Math.round(appState.totalPoints);
    
    console.log('Новый баланс подготовлен к отправке:', appState.totalPoints, '-> округленный:', pointsBalance);
    
    const userData = {
        points_balance: pointsBalance, // Округляем до целого числа
        daily_tasks: appState.history, // Весь массив истории сохраняется сюда
        settings: {
            ...appState.dailyData,
            dailyBonusId: appState.dailyBonusId,
            dailyBonusDate: appState.dailyBonusDate,
            x2ButtonActive: appState.x2ButtonActive,
            x2ButtonTaskId: appState.x2ButtonTaskId
        },
        purchase_history: appState.purchaseHistory
    };

    console.log('Отправляемые данные:', userData);

    const { data, error } = await window.sb
        .from('user_data')
        .upsert({ 
            user_id: userId, 
            ...userData,
            updated_at: new Date().toISOString()
        })
        .select();

    if (error) {
        console.error('Ошибка сохранения:', error);
        showNotification('შენახვის შეცდომა', 'error');
    } else {
        console.log('Данные успешно сохранены в Supabase');
        // НЕ вызываем loadFromSupabase после сохранения!
    }
}

// Загрузка из облака
async function loadFromSupabase() {
    const { success, session } = await window.authAPI.getSession();
    if (!success || !session) return;

    const userId = session.user.id;
    
    const { data, error } = await window.sb
        .from('user_data')
        .select('*')
        .eq('user_id', userId)
        .single();

    if (error && error.code !== 'PGRST116') {
        console.error('Ошибка загрузки:', error);
        return;
    }

    if (data) {
        appState.totalPoints = data.points_balance || 0;
        
        // Проверяем и загружаем историю из daily_tasks
        if (data.daily_tasks && Array.isArray(data.daily_tasks)) {
            appState.history = data.daily_tasks;
        } else {
            appState.history = []; // Всегда инициализируем как массив
        }
        
        appState.dailyData = data.settings || { tasks: {} };
        appState.purchaseHistory = data.purchase_history || [];
        
        // Загружаем бонусные данные
        if (data.settings) {
            appState.dailyBonusId = data.settings.dailyBonusId;
            appState.dailyBonusDate = data.settings.dailyBonusDate;
            appState.x2ButtonActive = data.settings.x2ButtonActive || false;
            appState.x2ButtonTaskId = data.settings.x2ButtonTaskId;
        }
        
        console.log('Данные загружены из Supabase');
        console.log('История загружена:', appState.history.length, 'записей');
        console.log('Бонус ID:', appState.dailyBonusId, 'Дата:', appState.dailyBonusDate);
    }
}

// Обновление отображения поинтов
function updatePointsDisplay() {
    const pointsDisplay = document.getElementById('totalPoints');
    if (pointsDisplay) {
        const oldValue = pointsDisplay.textContent;
        pointsDisplay.textContent = appState.totalPoints.toFixed(1);
        console.log('Баланс обновлен:', oldValue, '->', pointsDisplay.textContent);
    } else {
        console.log('totalPoints элемент не найден!');
    }
    
    // Обновляем баланс и в админ-панели
    const adminBalance = document.getElementById('adminBalance');
    if (adminBalance) {
        const oldValue = adminBalance.textContent;
        adminBalance.textContent = appState.totalPoints.toFixed(1);
        console.log('Админ баланс обновлен:', oldValue, '->', adminBalance.textContent);
    } else {
        console.log('adminBalance не найден!');
    }
}

// Обработка выполнения задачи
async function handleTaskComplete(e) {
    console.log('=== Начало выполнения задачи ===');
    console.log('Клик по кнопке:', e.target);
    
    const taskId = parseInt(e.target.getAttribute('data-task-id'));
    const countElement = document.getElementById(`count-${taskId}`);
    
    console.log('ID задачи:', taskId);
    console.log('Элемент счетчика:', countElement);
    
    if (!countElement) {
        console.log('Элемент счетчика не найден для ID:', taskId);
        return;
    }
    
    const count = parseInt(countElement.value);
    console.log('Количество:', count);
    
    const task = tasks.find(t => t.id === taskId);
    console.log('Найденная задача:', task);
    
    if (!task || count <= 0) {
        console.log('Неверные данные: задача не найдена или количество <= 0');
        return;
    }

    // Проверяем лимиты перед выполнением
    const limitInfo = checkLimits(task);
    console.log('Проверка лимитов:', limitInfo);
    
    if (!limitInfo.canComplete) {
        console.log('Лимит исчерпан!');
        showNotification(`Лимит исчерпан! ${getLimitText(limitInfo)}`, 'error');
        return;
    }
    
    if (count > limitInfo.remaining) {
        console.log('Превышен лимит!');
        showNotification(`Превышен лимит! ${getLimitText(limitInfo)}`, 'error');
        return;
    }

    // Применяем X2 множитель
    const bonusMultiplier = applyX2ToTask(taskId);
    let totalPoints = task.points * count * bonusMultiplier;
    
    console.log('Баланс до выполнения:', appState.totalPoints, '(тип:', typeof appState.totalPoints, ')');
    console.log('Выполнение задачи:', task.name, 'множитель:', bonusMultiplier, 'очки:', totalPoints);
    
    // 1. Сначала обновляем appState.totalPoints (единый источник правды)
    if (typeof appState.totalPoints !== 'number') {
        appState.totalPoints = parseFloat(appState.totalPoints) || 0;
    }
    
    appState.totalPoints += totalPoints;
    console.log('Баланс после выполнения:', appState.totalPoints, '(тип:', typeof appState.totalPoints, ')');

    // 2. Добавляем в историю с учетом бонуса
    if (!appState.history || !Array.isArray(appState.history)) {
        appState.history = [];
    }
    
    const historyEntry = {
        taskId: task.id,
        taskName: task.name,
        points: totalPoints, // Уже с учетом бонуса
        count: count,
        date: new Date().toISOString(),
        type: 'task',
        bonus: bonusMultiplier === 2 ? 'x2' : null
    };
    
    appState.history.unshift(historyEntry);
    console.log('Добавлена запись в историю:', historyEntry);

    // 3. Обновляем ежедневные данные
    if (!appState.dailyData) {
        appState.dailyData = { date: appState.currentDate, tasks: {} };
    }
    
    if (!appState.dailyData.tasks) {
        appState.dailyData.tasks = {};
    }
    
    console.log('dailyData до обновления:', appState.dailyData);
    console.log('tasks объект:', appState.dailyData.tasks);
    
    // Сохраняем информацию о выполнении задачи
    const taskExecution = {
        taskId: task.id,
        count: count,
        completed: true,
        timestamp: new Date().toISOString(),
        type: task.type // Сохраняем тип задачи (daily, weekly, monthly, unlimited)
    };
    
    appState.dailyData.tasks[task.id] = taskExecution;
    
    console.log('Сохранено выполнение задачи:', taskExecution);
    console.log('dailyData после обновления:', appState.dailyData);

    // 4. Обновляем интерфейс
    console.log('Обновляем интерфейс...');
    updatePointsDisplay();
    renderDailyTasks();
    renderHistory();
    
    // 5. ТОЛЬКО ПОТОМ сохраняем в Supabase
    console.log('Сохраняем в Supabase...');
    await saveToSupabase();
    
    // Показываем уведомление с учетом бонуса
    let notificationText = `დავალება "${task.name}" შესრულებულია! +${totalPoints} pts`;
    if (bonusMultiplier === 2) {
        notificationText = `🔥 დავალება "${task.name}" შესრულებულია X2 ბონუსით! +${totalPoints} pts`;
    }
    
    console.log('დავალება წარმატებით შესრულდა!');
    showNotification(notificationText, 'success');
}

function renderAll() {
    updatePointsDisplay();
    renderDailyTasks();
    renderHistory();
    renderShop();
}

// Отрисовка ежедневных задач с категориями
function renderDailyTasks() {
    const dailyTasksContainer = document.getElementById('dailyTasks');
    if (!dailyTasksContainer) return;
    
    dailyTasksContainer.innerHTML = '';
    
    Object.entries(taskCategories).forEach(([categoryKey, category]) => {
        const categoryDiv = document.createElement('div');
        categoryDiv.className = 'task-category';
        
        const categoryHeader = document.createElement('div');
        categoryHeader.className = 'category-header';
        categoryHeader.innerHTML = '<h3><i class="fas ' + category.icon + '"></i> ' + category.name + '</h3><button class="category-toggle"><i class="fas fa-chevron-down"></i></button>';
        
        const categoryContent = document.createElement('div');
        categoryContent.className = 'category-content';
        
        const tasksGrid = document.createElement('div');
        tasksGrid.className = 'tasks-grid';
        
        category.tasks.forEach(task => {
            const taskDiv = document.createElement('div');
            taskDiv.className = 'task-item';
            
            // Проверяем лимиты с логированием
            console.log('=== Проверка лимитов для задачи:', task.name, '===');
            const limitInfo = checkLimits(task);
            console.log('Результат проверки:', limitInfo);
            
            // Проверяем бонусный статус
            const bonusStatus = getBonusStatus(task.id);
            console.log('Бонусный статус для', task.name, ':', bonusStatus);
            
            const completed = isTaskCompleted(task);
            if (completed) {
                taskDiv.classList.add('completed');
            }
            
            // Добавляем класс для задачи с активированным X2
            if (appState.x2ButtonActive && appState.x2ButtonTaskId == task.id) {
                taskDiv.classList.add('x2-active');
                console.log('🔥 X2 АКТИВНАЯ ЗАДАЧА:', task.name);
            }
            
            // Определяем состояние кнопки
            let buttonText = 'Выполнить';
            let buttonDisabled = completed;
            
            if (!limitInfo.canComplete) {
                buttonText = 'Лимит исчерпан';
                buttonDisabled = true;
                taskDiv.classList.add('limit-exceeded');
                console.log('Задача заблокирована по лимитам:', task.name);
            }
            
            // Формируем текст поинтов с учетом бонуса
            let pointsText = task.points + ' pts';
            if (appState.x2ButtonActive && appState.x2ButtonTaskId === task.id) {
                pointsText = task.points + ' pts 🔥 X2 АКТИВЕН';
            }
            
            // Формируем текст лимитов
            let limitText = getLimitText(limitInfo);
            if (bonusStatus.buttonActive && bonusStatus.remaining > 0) {
                limitText += ' (X2: ' + bonusStatus.remaining + '/2)';
            }
            
            const taskHtml = '<div class="task-left"><span class="task-name">' + task.name + '</span><div class="task-meta"><span class="task-points">' + pointsText + '</span><span class="task-limits">' + limitText + '</span></div></div><div class="task-right"><div class="task-selector"><select id="count-' + task.id + '">' + Array.from({length: Math.min(limitInfo.remaining + 1, 11)}, (_, i) => '<option value="' + i + '">' + i + '</option>').join('') + '</select><button class="task-complete-btn" data-task-id="' + task.id + '"' + (buttonDisabled ? ' disabled' : '') + '>' + buttonText + '</button></div></div>';
            
            console.log('HTML для задачи', task.name, '(ID:', task.id, '):');
            console.log('ID элемента select: count-' + task.id);
            
            taskDiv.innerHTML = taskHtml;
            
            tasksGrid.appendChild(taskDiv);
        });
        
        categoryContent.appendChild(tasksGrid);
        categoryDiv.appendChild(categoryHeader);
        categoryDiv.appendChild(categoryContent);
        dailyTasksContainer.appendChild(categoryDiv);
        
        // Обработчик для выпадающего списка
        categoryHeader.addEventListener('click', () => {
            categoryContent.classList.toggle('collapsed');
            const icon = categoryHeader.querySelector('.category-toggle i');
            icon.classList.toggle('fa-chevron-down');
            icon.classList.toggle('fa-chevron-up');
        });
    });
    
    // Обновляем кнопку X2
    updateX2Button();
    
    // Добавляем обработчики для кнопок выполнения задач
    const taskButtons = dailyTasksContainer.querySelectorAll('.task-complete-btn');
    console.log('Найдено кнопок задач:', taskButtons.length);
    
    taskButtons.forEach(btn => {
        btn.addEventListener('click', handleTaskComplete);
    });
}

// Обновление состояния кнопки X2
function updateX2Button() {
    const x2Button = document.getElementById('x2Button');
    if (!x2Button) {
        console.log('Кнопка X2 не найдена!');
        return;
    }
    
    const today = new Date().toISOString().split('T')[0];
    
    // Проверяем лимит использования кнопки (2 раза в день)
    const todayStart = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    let x2UsesToday = 0;
    
    if (appState.history && Array.isArray(appState.history)) {
        appState.history.forEach(entry => {
            if (entry.bonus === 'x2') {
                const entryDate = new Date(entry.date);
                if (entryDate >= todayStart && entryDate < new Date(todayStart.getTime() + 24 * 60 * 60 * 1000)) {
                    x2UsesToday++;
                }
            }
        });
    }
    
    const remainingUses = Math.max(0, 2 - x2UsesToday);
    
    console.log('X2 использований сегодня:', x2UsesToday, 'Осталось:', remainingUses);
    
    if (remainingUses === 0) {
        // Кнопка исчерпана на сегодня
        x2Button.disabled = true;
        x2Button.classList.remove('active');
        x2Button.innerHTML = '<span class="x2-icon">🔥</span><span class="x2-text">ხვალ</span>';
        x2Button.title = 'X2 ლიმიტი ამოიწურა დღეს! დაბრუნდეთ ხვალ.';
    } else if (appState.x2ButtonActive) {
        // Кнопка активна
        x2Button.disabled = false;
        x2Button.classList.add('active');
        x2Button.innerHTML = '<span class="x2-icon">🔥</span><span class="x2-text">X2 აქტიურია (' + remainingUses + '/2)</span>';
        x2Button.title = 'X2 ბონუსი გააქტიურებულია! დარჩენილია გამოყენებები: ' + remainingUses;
    } else {
        // Кнопка неактивна
        x2Button.disabled = false;
        x2Button.classList.remove('active');
        x2Button.innerHTML = '<span class="x2-icon">🔥</span><span class="x2-text">გააქტიურე X2</span>';
        x2Button.title = 'გააქტიურე X2 ბონუსი (დარჩენილია ' + remainingUses + ' ჯერ დღეს)';
    }
    
    console.log('Кнопка X2 обновлена. Осталось использований:', remainingUses);
}

// Отрисовка истории
function renderHistory() {
    const historyContent = document.getElementById('historyContent');
    if (!historyContent) {
        console.log('historyContent not found!');
        return;
    }
    
    historyContent.innerHTML = '';
    
    // Убедимся что appState.history это массив
    if (!appState.history || !Array.isArray(appState.history) || appState.history.length === 0) {
        historyContent.innerHTML = '<p>История пуста</p>';
        return;
    }
    
    console.log('Рендерим историю с', appState.history.length, 'записями');
    
    appState.history.forEach(entry => {
        const entryDiv = document.createElement('div');
        entryDiv.className = 'history-entry';
        
        // Определяем класс и цвет в зависимости от типа
        let colorClass = 'positive'; // по умолчанию зеленый
        let sign = '+';
        let icon = '📝';
        
        if (entry.type === 'purchase') {
            colorClass = 'purchase';
            sign = '-';
            icon = '🛒';
        } else if (entry.type === 'admin') {
            colorClass = 'admin';
            sign = '-';
            icon = '⚙️';
        } else if (entry.bonus === 'x2') {
            colorClass = 'bonus';
            icon = '🔥';
        }
        
        entryDiv.classList.add(colorClass);
        
        const date = new Date(entry.date);
        const dateStr = date.toLocaleDateString('ru-RU');
        const timeStr = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
        
        // Формируем описание
        let description = entry.taskName || entry.description || 'Неизвестная операция';
        
        entryDiv.innerHTML = '<div class="history-left"><span class="history-icon">' + icon + '</span><div class="history-info"><strong>' + description + '</strong><small>' + dateStr + ' ' + timeStr + '</small></div></div><div class="history-right"><span class="history-amount" style="color: ' + (colorClass === 'positive' ? '#28a745' : colorClass === 'purchase' ? '#dc3545' : colorClass === 'admin' ? '#6c757d' : '#ff6b6b') + '; font-weight: bold;">' + sign + entry.points + ' pts</span></div>';
        
        historyContent.appendChild(entryDiv);
    });
    
    console.log('История отрендерена');
}

// Проверка выполнения задачи
function isTaskCompleted(task) {
    if (task.type === 'unlimited') return false;
    
    const today = new Date().toISOString().split('T')[0];
    const taskData = appState.dailyData?.tasks?.[task.id];
    
    if (!taskData) return false;
    
    if (task.type === 'daily') {
        return taskData.date === today;
    } else if (task.type === 'weekly') {
        const taskDate = new Date(taskData.timestamp);
        const weekAgo = new Date();
        weekAgo.setDate(weekAgo.getDate() - 7);
        return taskDate > weekAgo;
    } else if (task.type === 'monthly') {
        const taskDate = new Date(taskData.timestamp);
        const monthAgo = new Date();
        monthAgo.setMonth(monthAgo.getMonth() - 1);
        return taskDate > monthAgo;
    }
    
    return false;
}

// Отрисовка истории
function renderHistory() {
    const historyContent = document.getElementById('historyContent');
    if (!historyContent) {
        console.log('historyContent not found!');
        return;
    }
    
    historyContent.innerHTML = '';
    
    // Убедимся что appState.history это массив
    if (!appState.history || !Array.isArray(appState.history) || appState.history.length === 0) {
        historyContent.innerHTML = '<p>История пуста</p>';
        return;
    }
    
    console.log('Рендерим историю с', appState.history.length, 'записями');
    
    appState.history.forEach(entry => {
        const entryDiv = document.createElement('div');
        entryDiv.className = 'history-entry';
        
        // Определяем класс и цвет в зависимости от типа
        let colorClass = 'positive'; // по умолчанию зеленый
        let sign = '+';
        let icon = '📝';
        
        if (entry.type === 'purchase') {
            colorClass = 'purchase';
            sign = '-';
            icon = '🛒';
        } else if (entry.type === 'admin') {
            colorClass = 'admin';
            sign = '-';
            icon = '⚙️';
        } else if (entry.bonus === 'x2') {
            colorClass = 'bonus';
            icon = '🔥';
        }
        
        entryDiv.classList.add(colorClass);
        
        const date = new Date(entry.date);
        const dateStr = date.toLocaleDateString('ru-RU');
        const timeStr = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
        
        // Формируем описание
        let description = entry.taskName || entry.description || 'Неизвестная операция';
        
        entryDiv.innerHTML = '<div class="history-left"><span class="history-icon">' + icon + '</span><div class="history-info"><strong>' + description + '</strong><small>' + dateStr + ' ' + timeStr + '</small></div></div><div class="history-right"><span class="history-amount" style="color: ' + (colorClass === 'positive' ? '#28a745' : colorClass === 'purchase' ? '#dc3545' : colorClass === 'admin' ? '#6c757d' : '#ff6b6b') + '; font-weight: bold;">' + sign + entry.points + ' pts</span></div>';
        
        historyContent.appendChild(entryDiv);
    });
    
    console.log('История отрендерена');
}

// Отрисовка магазина
function renderShop() {
    console.log('renderShop called');
    const shopGrid = document.getElementById('shopGrid');
    console.log('shopGrid element:', shopGrid);
    if (!shopGrid) {
        console.log('shopGrid not found!');
        return;
    }
    
    console.log('Текущий баланс:', appState.totalPoints);
    console.log('shopItems:', shopItems);
    shopGrid.innerHTML = '';
    
    shopItems.forEach(item => {
        console.log('=== Рендер товара:', item.name, '===');
        
        // Проверяем лимиты
        const limitInfo = checkPurchaseLimits(item);
        console.log('Лимиты для', item.name, ':', limitInfo);
        console.log('Тип товара:', item.type, 'Макс. лимит:', item.max);
        
        // Проверяем баланс
        const canAfford = appState.totalPoints >= item.price;
        console.log('Хватает ли поинтов:', canAfford, '(нужно:', item.price, ', есть:', appState.totalPoints, ')');
        
        // Определяем можно ли купить
        const canBuy = limitInfo.canBuy && canAfford;
        console.log('Можно ли купить:', canBuy, 'для товара:', item.name);
        console.log('Причина блокировки:');
        if (!canAfford) console.log('  - Недостаточно поинтов');
        if (!limitInfo.canBuy) console.log('  - Лимит исчерпан');
        if (!limitInfo.canBuy && limitInfo.period === 'unlimited') console.log('  - Это безлимитный товар, но canBuy=false');
        if (!limitInfo.canBuy && limitInfo.maxCount === 0) console.log('  - maxCount=0, возможно проблема в данных');
        
        const shopItem = document.createElement('div');
        shopItem.className = 'shop-item';
        
        // Добавляем классы для стилей
        if (!canAfford) {
            shopItem.classList.add('no-funds');
        }
        if (!limitInfo.canBuy && limitInfo.period !== 'unlimited' && limitInfo.maxCount > 0) {
            shopItem.classList.add('limit-exceeded');
        }
        
        // Формируем описание
        let description = '';
        if (item.id === 'money_temu') {
            description = '5 GEL на Temu (эквивалент 50 поинтов)';
        } else {
            description = item.name;
        }
        
        // Определяем текст кнопки
        let buttonText = 'Купить';
        if (!canAfford) {
            buttonText = 'Недостаточно pts';
        } else if (!limitInfo.canBuy && limitInfo.period !== 'unlimited' && limitInfo.maxCount > 0) {
            buttonText = 'Лимит исчерпан';
        }
        
        shopItem.innerHTML = '<div class="shop-header"><h3>' + item.name + '</h3><div class="shop-price">' + item.price + ' pts</div></div><div class="shop-description">' + description + '</div><div class="shop-limit">' + getPurchaseLimitText(limitInfo) + '</div><button class="buy-btn" data-item-id="' + item.id + '"' + (canBuy ? '' : ' disabled') + '>' + buttonText + '</button>';
        
        shopGrid.appendChild(shopItem);
    });
    
    console.log('Shop rendered with', shopGrid.children.length, 'items');
    
    // Добавляем обработчики для кнопок покупки
    const buyButtons = shopGrid.querySelectorAll('.buy-btn');
    console.log('Найдено кнопок покупки:', buyButtons.length);
    
    buyButtons.forEach(btn => {
        btn.addEventListener('click', (e) => {
            console.log('Клик по кнопке покупки:', e.target);
            const itemId = e.target.getAttribute('data-item-id');
            console.log('ID товара:', itemId);
            buyItem(itemId);
        });
    });
}

// Обработка покупки
async function buyItem(itemId) {
    console.log('=== Начало обработки покупки ===');
    console.log('ID товара:', itemId);
    
    const item = shopItems.find(i => i.id === itemId);
    
    if (!item) {
        console.log('Товар не найден для ID:', itemId);
        showNotification('Товар не найден', 'error');
        return;
    }
    
    console.log('Найден товар:', item);
    
    // Проверяем хватает ли баллов
    if (appState.totalPoints < item.price) {
        console.log('Недостаточно поинтов! Нужно:', item.price, 'Есть:', appState.totalPoints);
        showNotification('Недостаточно поинтов!', 'error');
        return;
    }
    
    // Проверяем лимиты
    const limitInfo = checkPurchaseLimits(item);
    console.log('Проверка лимитов:', limitInfo);
    
    if (!limitInfo.canBuy) {
        console.log('Лимит исчерпан для товара:', item.name);
        showNotification("Лимит на этот товар исчерпан!", 'error');
        return;
    }
    
    console.log('Все проверки пройдены, показываем модальное окно...');
    
    // Показываем модальное окно подтверждения
    showConfirmModal(item);
}

// Показать модальное окно подтверждения
function showConfirmModal(item) {
    const modal = document.getElementById('confirmModal');
    const modalItemName = document.getElementById('modalItemName');
    const modalItemDescription = document.getElementById('modalItemDescription');
    const modalItemPrice = document.getElementById('modalItemPrice');
    
    // Заполняем данными
    modalItemName.textContent = item.name;
    
    let description = item.name;
    if (item.id === 'money_temu') {
        description = '5 GEL на Temu (эквивалент 50 поинтов)';
    }
    modalItemDescription.textContent = description;
    
    modalItemPrice.textContent = item.price;
    
    // Сохраняем товар для подтверждения
    window.pendingPurchase = item;
    
    // Показываем модальное окно
    modal.style.display = 'block';
}

// Закрыть модальное окно
function closeConfirmModal() {
    const modal = document.getElementById('confirmModal');
    modal.style.display = 'none';
    window.pendingPurchase = null;
}

// Подтвердить покупку
async function confirmPurchase() {
    const item = window.pendingPurchase;
    if (!item) {
        console.log('Нет ожидающей покупки');
        return;
    }
    
    console.log('=== Подтверждаем покупку ===');
    console.log('Товар:', item);
    console.log('История до покупки:', appState.history);
    console.log('Баланс до покупки:', appState.totalPoints);
    
    // Закрываем модальное окно
    closeConfirmModal();
    
    // 1. Сначала обновляем appState.totalPoints (единый источник правды)
    appState.totalPoints -= item.price;
    console.log('Баланс после списания:', appState.totalPoints);
    
    // 2. Добавляем в историю покупок
    if (!appState.purchaseHistory || !Array.isArray(appState.purchaseHistory)) {
        appState.purchaseHistory = [];
    }
    
    const purchaseEntry = {
        itemId: item.id,
        name: item.name,
        price: item.price,
        date: new Date().toISOString()
    };
    
    appState.purchaseHistory.push(purchaseEntry);
    
    // 3. Добавляем в общую историю
    if (!appState.history || !Array.isArray(appState.history)) {
        appState.history = [];
    }
    
    const historyEntry = {
        taskName: 'Покупка: ' + item.name,
        points: item.price,
        date: new Date().toISOString(),
        type: 'purchase'
    };
    
    appState.history.unshift(historyEntry);
    
    console.log('Добавлена запись в историю:', historyEntry);
    console.log('Вся история после добавления:', appState.history);
    
    // 4. Обновляем интерфейс
    console.log('Обновляем интерфейс...');
    updatePointsDisplay();
    renderShop();
    renderHistory();
    
    // 5. ТОЛЬКО ПОТОМ сохраняем в Supabase
    console.log('Сохраняем в Supabase...');
    await saveToSupabase();
    
    let description = item.name;
    if (item.id === 'money_temu') {
        description = '5 GEL на Temu (эквивалент 50 поинтов)';
    }
    
    console.log('Покупка завершена успешно!');
    showNotification('შეძენილია: ' + description + '! -' + item.price + ' pts', 'success');
}

// --- АДМИН-ПАНЕЛЬ ---

function openAdminPanel() {
    const login = prompt('Введите логин админа:');
    if (login !== 'admin') {
        showNotification('Неверный логин', 'error');
        return;
    }
    
    const password = prompt('Введите пароль админа:');
    if (password !== 'admin') {
        showNotification('Неверный пароль', 'error');
        return;
    }
    
    const newPoints = prompt('Текущий баланс: ' + appState.totalPoints + ' pts\nВведите новый баланс:');
    if (newPoints === null) return;
    
    const points = parseFloat(newPoints);
    if (isNaN(points)) {
        showNotification('Некорректное значение', 'error');
        return;
    }
    
    const difference = points - appState.totalPoints;
    
    // 1. Сначала обновляем appState.totalPoints
    appState.totalPoints = points;
    
    // 2. Добавляем запись в историю
    const historyEntry = {
        description: 'Админ: изменение баланса на ' + difference + ' pts',
        points: Math.abs(difference),
        date: new Date().toISOString(),
        type: 'admin'
    };
    
    appState.history.unshift(historyEntry);
    
    // 3. Обновляем интерфейс
    updatePointsDisplay();
    renderHistory();
    
    // 4. ТОЛЬКО ПОТОМ сохраняем в Supabase
    saveToSupabase();
    
    showNotification('ბალანსი შეიცვალა ' + points + ' pts', 'success');
}

// Показ уведомлений
function showNotification(message, type = 'info') {
    const n = document.createElement('div');
    n.className = 'notification ' + type;
    n.textContent = message;
    document.body.appendChild(n);
    setTimeout(() => n.remove(), 3000);
}

// Инициализация
async function initApp() {
    // Проверяем сессию
    const { success, session } = await window.authAPI.getSession();
    if (!success || !session) {
        window.location.href = 'login.html';
        return;
    }
    
    // Показываем пользовательский интерфейс
    const userSection = document.querySelector('.user-section');
    if (userSection) {
        userSection.style.display = 'flex';
    }
    
    const userEmail = document.getElementById('userEmail');
    if (userEmail && session.user.email) {
        userEmail.textContent = session.user.email;
    }
    
    // Загружаем данные
    await loadFromSupabase();
    
    // НЕ генерируем бонус автоматически - только по кнопке!
    console.log('=== Данные загружены, бонус будет генерироваться по кнопке ===');
    
    // Обработчик выхода
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
            await window.authAPI.signOut();
            window.location.href = 'login.html';
        });
    }
    
    // Обработчик админ-кнопки
    const adminBtn = document.getElementById('adminBtn');
    if (adminBtn) {
        adminBtn.addEventListener('click', openAdminPanel);
    }
    
    // Обработчик для закрытия модального окна при клике на фон
    const modal = document.getElementById('confirmModal');
    if (modal) {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                closeConfirmModal();
            }
        });
    }
    
    // Обработчики вкладок
    const tabButtons = document.querySelectorAll('.tab-btn');
    const tabContents = document.querySelectorAll('.tab-content');
    
    tabButtons.forEach(button => {
        button.addEventListener('click', () => {
            tabButtons.forEach(btn => btn.classList.remove('active'));
            tabContents.forEach(content => content.classList.remove('active'));
            
            button.classList.add('active');
            const tabId = button.getAttribute('data-tab');
            const targetTab = document.getElementById(tabId + '-tab');
            if (targetTab) {
                targetTab.classList.add('active');
            }
            
            // Перерисовываем содержимое вкладки
            if (tabId === 'shop') {
                renderShop();
            } else if (tabId === 'history') {
                renderHistory();
            } else if (tabId === 'daily') {
                renderDailyTasks();
            } else if (tabId === 'admin') {
                renderAdminPanel();
            }
        });
    });
    
    // Первоначальная отрисовка
    renderAll();
}

// Отрисовка админ-панели
function renderAdminPanel() {
    const adminBalance = document.getElementById('adminBalance');
    if (adminBalance) {
        adminBalance.textContent = appState.totalPoints.toFixed(1);
    }
    
    // Также обновляем основной баланс на всякий случай
    const pointsDisplay = document.getElementById('totalPoints');
    if (pointsDisplay) {
        pointsDisplay.textContent = appState.totalPoints.toFixed(1);
    }
}

document.addEventListener('DOMContentLoaded', initApp);

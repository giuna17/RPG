// Состояние приложения
let appState = {
    totalPoints: 0,
    history: [],
    savedDays: {},
    adminMultipliers: {},
    currentDate: new Date().toISOString().split('T')[0],
    dailyData: { tasks: {} }
};

// Основные данные приложения с категориями
const taskCategories = {
    personal: {
        name: "🧼 Уход за собой",
        icon: "fa-shower",
        tasks: [
            { id: 11, name: "Take shower", points: 8, limits: "Max 3/week", type: "weekly", maxCount: 3 },
            { id: 14, name: "Drink 1.5L water", points: 1.5, limits: "Max 1/day", type: "daily", maxCount: 1 },
            { id: 16, name: "Pet carry", points: 1.5, limits: "Max 2/day", type: "daily", maxCount: 2 },
            { id: 17, name: "No internet (1 hr)", points: 1, limits: "Max 10 hrs/day", type: "daily", maxCount: 10 },
            { id: 18, name: "Brush teeth", points: 1, limits: "Max 2/day", type: "daily", maxCount: 2 },
            { id: 19, name: "Make coffee", points: 0.5, limits: "Max 3/day", type: "daily", maxCount: 3 },
            { id: 20, name: "Go to hospital", points: 10, limits: "Max 1/6 months", type: "monthly6", maxCount: 1 },
            { id: 4, name: "Go to dentist", points: 20, limits: "Unlimited", type: "unlimited" }
        ]
    },
    cleaning: {
        name: "🧹 Уборка по дому",
        icon: "fa-broom",
        tasks: [
            { id: 5, name: "Wash floors", points: 5, limits: "Max 5/week", type: "weekly", maxCount: 5 },
            { id: 6, name: "Sweep floors", points: 3, limits: "Max 5/week", type: "weekly", maxCount: 5 },
            { id: 7, name: "Dust from shelves", points: 3, limits: "Max 5/week", type: "weekly", maxCount: 5 },
            { id: 9, name: "Clean toilet", points: 5, limits: "Max 1/week", type: "weekly", maxCount: 1 },
            { id: 10, name: "Clean fridge", points: 4.5, limits: "Max 1/week", type: "weekly", maxCount: 1 },
            { id: 12, name: "Wash windows (min 5)", points: 3.5, limits: "Max 10/week", type: "weekly", maxCount: 10 },
            { id: 13, name: "Clean all mirrors", points: 3, limits: "Max 3/week", type: "weekly", maxCount: 3 },
            { id: 1, name: "Wash dishes (min 5)", points: 1, limits: "Unlimited", type: "unlimited" },
            { id: 2, name: "Take out trash (min 3 bags)", points: 2, limits: "Unlimited", type: "unlimited" }
        ]
    },
    kitchen: {
        name: "🍳 Кухня",
        icon: "fa-utensils",
        tasks: [
            { id: 15, name: "Cook simple dish", points: 1.5, limits: "Max 3/day", type: "daily", maxCount: 3 },
            { id: 3, name: "Go to shop", points: 2, limits: "Unlimited", type: "unlimited" }
        ]
    }
};

// Получаем все задачи в плоском массиве для совместимости
const tasks = [];
Object.values(taskCategories).forEach(category => {
    tasks.push(...category.tasks);
});

// ТВОЙ НАСТОЯЩИЙ МАГАЗИН
const shopItems = [
    { id: 1, name: "Кино билет", price: 50, description: "Поход в кино" },
    { id: 2, name: "Ресторан", price: 100, description: "Ужин в ресторане" },
    { id: 3, name: "Новая игра", price: 200, description: "Видеоигра" },
    { id: 4, name: "Книга", price: 30, description: "Новая книга" },
    { id: 5, name: "Массаж", price: 80, description: "Час массажа" },
    { id: 6, name: "Концерт", price: 150, description: "Билет на концерт" },
    { id: 7, name: "Спортзал", price: 40, description: "Месяц в спортзале" },
    { id: 8, name: "Кафе", price: 25, description: "Кофе и десерт" },
    { id: 9, name: "Покупка одежды", price: 120, description: "Новая одежда" },
    { id: 10, name: "Путешествие", price: 500, description: "Выходные в другом городе" },
    { id: 11, name: "METRO", price: 8, description: "Проезд на метро" },
    { id: 12, name: "ТДИ", price: 15, description: "Товары для дома" },
    { id: 13, name: "ДП", price: 20, description: "Продукты для питания" }
];

// --- СИНХРОНИЗАЦИЯ С SUPABASE ---

// Сохранение в облако
async function saveToSupabase() {
    const { success, session } = await window.authAPI.getSession();
    if (!success || !session) return;

    const userId = session.user.id;
    
    // Вызываем твой метод из config
    await window.userAPI.saveUserData(userId, appState);
}

// Загрузка из облака
async function loadFromSupabase() {
    const { success, session } = await window.authAPI.getSession();
    if (!success || !session) {
        window.location.href = 'login.html';
        return;
    }

    const { data, error } = await window.sb
        .from('user_data')
        .select('*')
        .eq('user_id', session.user.id)
        .single();

    if (data) {
        // Раскладываем данные из колонок таблицы обратно в appState
        appState.totalPoints = data.points_balance || 0;
        appState.history = data.daily_tasks || [];
        appState.adminMultipliers = data.settings || {};
        // dailyData можно хранить внутри settings или отдельной колонкой
        if (data.settings?.dailyData) appState.dailyData = data.settings.dailyData;
        
        console.log('✅ Данные из Supabase загружены');
        renderAll();
    }
}

// --- ЛОГИКА ИНТЕРФЕЙСА ---

function updatePointsDisplay() {
    const pointsDisplay = document.getElementById('totalPoints');
    if (pointsDisplay) {
        pointsDisplay.textContent = appState.totalPoints.toFixed(1);
    }
}

async function handleTaskComplete(e) {
    const taskId = parseInt(e.target.getAttribute('data-task-id'));
    const count = parseInt(document.getElementById(`count-${taskId}`).value);
    const task = tasks.find(t => t.id === taskId);
    
    if (!task || count <= 0) return;

    // Обновляем баллы
    const totalPoints = task.points * count;
    appState.totalPoints += totalPoints;

    // Добавляем в историю
    const historyEntry = {
        taskId: task.id,
        taskName: task.name,
        points: totalPoints,
        count: count,
        date: new Date().toISOString(),
        type: 'task'
    };
    
    appState.history.unshift(historyEntry);

    // Обновляем ежедневные данные
    if (!appState.dailyData) {
        appState.dailyData = { date: appState.currentDate, tasks: {} };
    }
    
    appState.dailyData.tasks[task.id] = {
        taskId: task.id,
        count: count,
        completed: true,
        timestamp: new Date().toISOString()
    };

    // Обновляем счетчики задач
    if (!appState.taskCounts) {
        appState.taskCounts = {};
    }
    
    if (!appState.taskCounts[task.id]) {
        appState.taskCounts[task.id] = 0;
    }
    appState.taskCounts[task.id] += count;

    // Сохраняем и обновляем UI
    await saveToSupabase();
    updatePointsDisplay();
    renderDailyTasks();
    renderHistory();
    
    // Показываем уведомление
    showNotification(`Задача "${task.name}" выполнена! +${totalPoints} pts`, 'success');
}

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
            
            const completed = isTaskCompleted(task);
            if (completed) {
                taskDiv.classList.add('completed');
            }
            
            taskDiv.innerHTML = '<div class="task-info"><span class="task-name">' + task.name + '</span><span class="task-points">' + task.points + ' pts</span><span class="task-limits">' + task.limits + '</span></div><div class="task-selector"><select id="count-' + task.id + '">' + Array.from({length: 11}, (_, i) => '<option value="' + i + '">' + i + '</option>').join('') + '</select><button class="task-complete-btn" data-task-id="' + task.id + '"' + (completed ? ' disabled' : '') + '>Выполнить</button></div>';
            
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
    
    // Добавляем обработчики для кнопок выполнения
    document.querySelectorAll('.task-complete-btn').forEach(btn => {
        btn.addEventListener('click', handleTaskComplete);
    });
}

// Проверка выполнения задачи с учетом ограничений
function checkTaskCompletion(task, currentCount) {
    if (task.type === 'unlimited') return false;
    return currentCount >= task.maxCount;
}

// Получение метки типа задачи
function getTaskTypeLabel(type) {
    const labels = {
        'daily': 'Ежедневно',
        'weekly': 'Еженедельно',
        'monthly': 'Ежемесячно',
        'unlimited': 'Безлимит'
    };
    return labels[type] || type;
}

// Отрисовка истории
function renderHistory() {
    const historyContainer = document.getElementById('history-tab');
    if (!historyContainer) return;
    
    const historyContent = historyContainer.querySelector('.history-content') || 
                          historyContainer.querySelector('#historyContent');
    
    if (!historyContent) {
        historyContainer.innerHTML = '<div class="history-content" id="historyContent"></div>';
    }
    
    const contentDiv = document.getElementById('historyContent');
    contentDiv.innerHTML = '';
    
    if (!appState.history || appState.history.length === 0) {
        contentDiv.innerHTML = '<p>История пока пуста</p>';
        return;
    }
    
    appState.history.forEach(entry => {
        const entryDiv = document.createElement('div');
        entryDiv.className = 'history-entry';
        
        if (entry.type === 'purchase') {
            entryDiv.classList.add('purchase');
        } else {
            entryDiv.classList.add('positive');
        }
        
        const date = new Date(entry.date);
        const dateStr = date.toLocaleDateString('ru-RU');
        const timeStr = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
        
        entryDiv.innerHTML = '<div><strong>' + (entry.taskName || entry.name) + '</strong><small>' + dateStr + ' ' + timeStr + '</small></div><div>' + (entry.type === 'purchase' ? '-' : '+') + entry.points + ' pts</div>';
        
        contentDiv.appendChild(entryDiv);
    });
}

// Отрисовка магазина
function renderShop() {
    const shopGrid = document.getElementById('shopGrid');
    if (!shopGrid) return;
    
    shopGrid.innerHTML = '';
    
    shopItems.forEach(item => {
        const shopItem = document.createElement('div');
        shopItem.className = 'shop-item';
        
        const purchased = appState.purchaseHistory && 
                          appState.purchaseHistory.some(p => p.itemId === item.id);
        
        shopItem.innerHTML = '<h3>' + item.name + '</h3><p>' + item.description + '</p><div class="shop-item-price">' + item.price + ' pts</div><button class="buy-btn" data-item-id="' + item.id + '"' + (purchased || appState.totalPoints < item.price ? ' disabled' : '') + '>' + (purchased ? 'Куплено' : 'Купить') + '</button>';
        
        shopGrid.appendChild(shopItem);
    });
    
    // Добавляем обработчики для кнопок покупки
    document.querySelectorAll('.buy-btn').forEach(btn => {
        btn.addEventListener('click', handleBuyClick);
    });
}

// Обработка покупки
async function handleBuyClick(e) {
    const itemId = parseInt(e.target.getAttribute('data-item-id'));
    const item = shopItems.find(i => i.id === itemId);
    
    if (!item || appState.totalPoints < item.price) return;
    
    // Списываем поинты
    appState.totalPoints -= item.price;
    
    // Добавляем в историю покупок
    if (!appState.purchaseHistory) {
        appState.purchaseHistory = [];
    }
    
    const purchaseEntry = {
        itemId: item.id,
        name: item.name,
        price: item.price,
        date: new Date().toISOString()
    };
    
    appState.purchaseHistory.push(purchaseEntry);
    
    // Добавляем в общую историю
    const historyEntry = {
        taskName: `Покупка: ${item.name}`,
        points: item.price,
        date: new Date().toISOString(),
        type: 'purchase'
    };
    
    appState.history.unshift(historyEntry);
    
    // Сохраняем и обновляем UI
    await saveToSupabase();
    updatePointsDisplay();
    renderShop();
    renderHistory();
    
    showNotification(`Куплено: ${item.name}! -${item.price} pts`, 'success');
}

// Показ уведомлений
function showNotification(message, type = 'info') {
    const n = document.createElement('div');
    n.className = `notification ${type}`;
    n.textContent = message;
    document.body.appendChild(n);
    setTimeout(() => n.remove(), 3000);
}

// Инициализация
async function initApp() {
    await loadFromSupabase();
    
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
            await window.authAPI.signOut();
            window.location.href = 'login.html';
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
            const targetTab = document.getElementById(`${tabId}-tab`);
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
            }
        });
    });
    
    // Первоначальная отрисовка
    renderAll();
}

document.addEventListener('DOMContentLoaded', initApp);
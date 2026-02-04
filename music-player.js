// Музыкальный плейлист для фонового воспроизведения
class YouTubeMusicPlayer {
    constructor() {
        this.playlistId = 'PLMfU3OKs0Ke5S4jLQWQNWrVrdTm4hQJXn';
        this.videos = [];
        this.currentIndex = 0;
        this.audio = null;
        this.isPlaying = false;
        this.isLoaded = false;
        
        this.init();
    }
    
    async init() {
        try {
            // Создаем аудио элемент
            this.audio = new Audio();
            this.audio.loop = false;
            this.audio.volume = 0.3; // 30% громкость
            
            // Загружаем плейлист
            await this.loadPlaylist();
            
            // Создаем UI
            this.createUI();
            
            console.log('🎵 Музыкальный плейлист загружен');
        } catch (error) {
            console.error('❌ Ошибка загрузки музыки:', error);
        }
    }
    
    async loadPlaylist() {
        try {
            // Используем Invidious (альтернативный YouTube фронтенд) для получения аудио
            const invidiousUrl = `https://yewtu.be/api/v1/playlists/${this.playlistId}`;
            
            const response = await fetch(invidiousUrl);
            const playlistData = await response.json();
            
            this.videos = playlistData.videos.map(video => ({
                id: video.videoId,
                url: `https://yewtu.be/api/v1/videos/${video.videoId}`,
                title: video.title,
                author: video.author
            }));
            
            if (this.videos.length > 0) {
                this.isLoaded = true;
                console.log(`🎵 Загружено ${this.videos.length} треков из плейлиста`);
                this.loadCurrentTrack();
            }
        } catch (error) {
            console.error('❌ Ошибка загрузки плейлиста:', error);
            // Запасной вариант - прямые ссылки на популярные lo-fi треки
            this.videos = [
                { id: 'fH8A0Jl9nIc', url: 'https://www.youtube.com/watch?v=fH8A0Jl9nIc', title: 'Lo-fi Study Music' },
                { id: 'jfKfPfyJRdk', url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk', title: 'Chill Lofi Study Music' },
                { id: 'lTRiuFIU0rA', url: 'https://www.youtube.com/watch?v=lTRiuFIU0rA', title: 'Peaceful Piano Music' }
            ];
            this.isLoaded = true;
            console.log('🎵 Используем запасной плейлист');
        }
    }
    
    loadCurrentTrack() {
        if (this.videos.length === 0) return;
        
        const currentVideo = this.videos[this.currentIndex];
        
        // Используем Invidious API для получения аудио потока
        const audioUrl = `https://yewtu.be/api/v1/videos/${currentVideo.id}?format=opus`;
        
        this.audio.src = audioUrl;
        this.audio.load();
        
        // Обновляем информацию о текущем треке
        this.updateTrackInfo(currentVideo);
    }
    
    updateTrackInfo(video) {
        const btn = document.getElementById('musicToggle');
        if (!btn) return;
        
        // Добавляем информацию о треке в title кнопки
        btn.title = `${video.title} - ${video.author || 'YouTube'}`;
        
        console.log(`🎵 Сейчас играет: ${video.title}`);
    }
    
    createUI() {
        // Создаем кнопку управления музыкой
        const musicBtn = document.createElement('button');
        musicBtn.id = 'musicToggle';
        musicBtn.innerHTML = '🎵';
        musicBtn.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            width: 40px;
            height: 40px;
            border-radius: 50%;
            border: 2px solid rgba(255, 255, 255, 0.3);
            background: rgba(255, 255, 255, 0.1);
            backdrop-filter: blur(10px);
            color: white;
            font-size: 18px;
            cursor: pointer;
            z-index: 1000;
            transition: all 0.3s ease;
            display: flex;
            align-items: center;
            justify-content: center;
        `;
        
        // Обработчик клика
        musicBtn.addEventListener('click', () => this.toggle());
        
        // Обработчик окончания трека
        this.audio.addEventListener('ended', () => this.nextTrack());
        
        document.body.appendChild(musicBtn);
        
        // Обновляем иконку в зависимости от состояния
        this.updateButton();
    }
    
    async toggle() {
        if (!this.isLoaded) {
            await this.init();
            return;
        }
        
        if (this.isPlaying) {
            this.pause();
        } else {
            this.play();
        }
    }
    
    async play() {
        try {
            // Первое воспроизведение требует пользовательского взаимодействия
            await this.audio.play();
            this.isPlaying = true;
            this.updateButton();
            console.log('🎵 Музыка включена');
        } catch (error) {
            console.warn('🔇 Не удалось воспроизвести музыку:', error);
            // Показываем уведомление о необходимости клика
            this.showNotification('Нажмите еще раз для включения музыки');
        }
    }
    
    pause() {
        this.audio.pause();
        this.isPlaying = false;
        this.updateButton();
        console.log('🔇 Музыка выключена');
    }
    
    nextTrack() {
        this.currentIndex = (this.currentIndex + 1) % this.videos.length;
        this.loadCurrentTrack();
        if (this.isPlaying) {
            this.play();
        }
    }
    
    prevTrack() {
        this.currentIndex = (this.currentIndex - 1 + this.videos.length) % this.videos.length;
        this.loadCurrentTrack();
        if (this.isPlaying) {
            this.play();
        }
    }
    
    updateButton() {
        const btn = document.getElementById('musicToggle');
        if (!btn) return;
        
        if (this.isPlaying) {
            btn.innerHTML = '🎵';
            btn.style.background = 'rgba(52, 199, 89, 0.3)';
            btn.style.borderColor = 'rgba(52, 199, 89, 0.5)';
        } else {
            btn.innerHTML = '🎵';
            btn.style.background = 'rgba(255, 255, 255, 0.1)';
            btn.style.borderColor = 'rgba(255, 255, 255, 0.3)';
        }
    }
    
    showNotification(message) {
        // Создаем временное уведомление
        const notification = document.createElement('div');
        notification.textContent = message;
        notification.style.cssText = `
            position: fixed;
            top: 70px;
            right: 20px;
            background: rgba(0, 0, 0, 0.8);
            color: white;
            padding: 10px 15px;
            border-radius: 8px;
            font-size: 14px;
            z-index: 1001;
            animation: fadeInOut 3s ease-in-out;
        `;
        
        document.body.appendChild(notification);
        
        setTimeout(() => {
            if (notification.parentNode) {
                notification.remove();
            }
        }, 3000);
    }
}

// Добавляем CSS анимацию
const style = document.createElement('style');
style.textContent = `
    @keyframes fadeInOut {
        0% { opacity: 0; transform: translateY(-10px); }
        20% { opacity: 1; transform: translateY(0); }
        80% { opacity: 1; transform: translateY(0); }
        100% { opacity: 0; transform: translateY(-10px); }
    }
`;
document.head.appendChild(style);

// Инициализируем плеер при загрузке страницы
document.addEventListener('DOMContentLoaded', () => {
    window.musicPlayer = new YouTubeMusicPlayer();
});

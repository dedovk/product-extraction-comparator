import { useId, useState } from 'react'

export const MAX_IMPORT_FILE_SIZE = 100 * 1024 * 1024

function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function validateXmlFile(file) {
    if (!file) return 'Виберіть XML-файл.'
    if (!file.name.toLocaleLowerCase().endsWith('.xml')) return 'Можна вибрати лише файл із розширенням .xml.'
    if (file.size === 0) return 'Вибраний файл порожній.'
    if (file.size > MAX_IMPORT_FILE_SIZE) return 'Розмір XML-файла не може перевищувати 100 MB.'
    return ''
}

function ImportSourcePicker({
    sourceType,
    onSourceTypeChange,
    link,
    onLinkChange,
    file,
    onFileChange,
    onError,
    disabled = false,
}) {
    const inputId = useId()
    const [isDragging, setIsDragging] = useState(false)

    function selectFile(nextFile) {
        const validationError = validateXmlFile(nextFile)

        if (validationError) {
            onFileChange(null)
            onError(validationError)
            return
        }

        onError('')
        onFileChange(nextFile)
    }

    function switchSource(nextSourceType) {
        if (disabled || nextSourceType === sourceType) return
        onError('')
        onSourceTypeChange(nextSourceType)
    }

    return (
        <div className="import-source-picker">
            <div aria-label="Джерело імпорту" className="import-source-tabs" role="group">
                <button
                    aria-pressed={sourceType === 'link'}
                    className={sourceType === 'link' ? 'import-source-tab import-source-tab--active' : 'import-source-tab'}
                    disabled={disabled}
                    onClick={() => switchSource('link')}
                    type="button"
                >
                    За посиланням
                </button>
                <button
                    aria-pressed={sourceType === 'file'}
                    className={sourceType === 'file' ? 'import-source-tab import-source-tab--active' : 'import-source-tab'}
                    disabled={disabled}
                    onClick={() => switchSource('file')}
                    type="button"
                >
                    З файла
                </button>
            </div>

            {sourceType === 'link' ? (
                <div className="field-group">
                    <label className="field-label" htmlFor={`${inputId}-link`}>Посилання</label>
                    <input
                        className="field-input"
                        disabled={disabled}
                        id={`${inputId}-link`}
                        onChange={(event) => {
                            onError('')
                            onLinkChange(event.target.value)
                        }}
                        placeholder="https://example.com/feed.xml"
                        type="url"
                        value={link}
                    />
                </div>
            ) : (
                <div className="field-group">
                    <span className="field-label">XML-файл</span>
                    <label
                        className={`import-file-dropzone${isDragging ? ' import-file-dropzone--dragging' : ''}`}
                        htmlFor={`${inputId}-file`}
                        onDragEnter={(event) => {
                            event.preventDefault()
                            if (!disabled) setIsDragging(true)
                        }}
                        onDragLeave={() => setIsDragging(false)}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={(event) => {
                            event.preventDefault()
                            setIsDragging(false)
                            if (!disabled) selectFile(event.dataTransfer.files[0])
                        }}
                    >
                        <input
                            accept=".xml,application/xml,text/xml"
                            disabled={disabled}
                            id={`${inputId}-file`}
                            onChange={(event) => {
                                selectFile(event.target.files[0])
                                event.target.value = ''
                            }}
                            type="file"
                        />
                        <strong>{file ? 'Замінити XML-файл' : 'Вибрати XML-файл'}</strong>
                        <span>або перетягніть його сюди</span>
                    </label>

                    {file && (
                        <div className="import-file-summary">
                            <div>
                                <strong>{file.name}</strong>
                                <span>{formatFileSize(file.size)}</span>
                            </div>
                            <button
                                aria-label={`Прибрати файл ${file.name}`}
                                disabled={disabled}
                                onClick={() => {
                                    onError('')
                                    onFileChange(null)
                                }}
                                type="button"
                            >
                                ×
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}

export default ImportSourcePicker

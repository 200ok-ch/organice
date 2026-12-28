import React, { PureComponent } from 'react';

const SUPPORTED_IMAGE_EXTENSION = /\.(?:apng|avif|bmp|gif|heic|heif|jpe?g|png|svg|tiff?|webp)$/i;
const SUPPORTED_IMAGE_FORMATS = 'PNG, JPEG, GIF, SVG, WebP, AVIF, HEIC, HEIF, BMP and TIFF';

const escapeOrgLinkText = (text) =>
  text
    .replace(/\\/g, '\\\\')
    .replace(/\]/g, '\\]')
    .replace(/[\r\n]+/g, ' ');

export default class ImageAttachmentEditor extends PureComponent {
  constructor(props) {
    super(props);
    this.state = {
      file: null,
      linkText: '',
      isUploading: false,
      error: null,
    };
    this.fileInput = null;
    this.insertionRange = null;
    this.hasMounted = false;
    this.handleAddImage = this.handleAddImage.bind(this);
    this.handleFileInputRef = this.handleFileInputRef.bind(this);
    this.handleFileSelection = this.handleFileSelection.bind(this);
    this.handleLinkTextChange = this.handleLinkTextChange.bind(this);
    this.handleCancel = this.handleCancel.bind(this);
    this.handleInsert = this.handleInsert.bind(this);
  }

  componentDidMount() {
    this.hasMounted = true;
  }

  componentWillUnmount() {
    this.hasMounted = false;
    if (this.state.file) {
      this.props.onPendingChange(null);
    }
  }

  handleFileInputRef(input) {
    this.fileInput = input;
  }

  handleAddImage(event) {
    event.preventDefault();
    event.stopPropagation();

    if (!this.props.canAddImage || !this.fileInput) {
      return;
    }

    const textarea = this.props.getTextarea();
    if (!textarea) {
      return;
    }

    this.insertionRange = {
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
    };
    this.fileInput.value = '';
    this.props.onPendingChange(null);
    this.setState({
      file: null,
      error: null,
    });
    this.fileInput.click();
  }

  handleFileSelection(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file || !this.insertionRange) {
      return;
    }

    if (
      (file.type && !file.type.startsWith('image/')) ||
      !SUPPORTED_IMAGE_EXTENSION.test(file.name)
    ) {
      this.setState({
        file: null,
        error: `Choose an image in one of these formats: ${SUPPORTED_IMAGE_FORMATS}.`,
      });
      return;
    }

    this.setState({
      file,
      linkText: file.name,
      error: null,
    });
    this.props.onPendingChange(this.props.target);
  }

  handleLinkTextChange(event) {
    const linkText = event.target.value;
    this.setState({ linkText });
  }

  handleCancel(event) {
    event.preventDefault();
    event.stopPropagation();
    this.insertionRange = null;
    this.setState({
      file: null,
      isUploading: false,
      error: null,
    });
    this.props.onPendingChange(null);
  }

  async handleInsert(event) {
    event.preventDefault();
    event.stopPropagation();

    const { file, linkText } = this.state;
    const { canAddImage, createAttachmentFile, filePath, onInsert } = this.props;
    if (!file || !canAddImage || this.state.isUploading || !filePath) {
      return;
    }

    const separator = filePath.lastIndexOf('/');
    const directory = separator > 0 ? filePath.substring(0, separator) : '';
    const safeFilename = file.name.replace(/[\\/]/g, '_').trim() || 'image';
    const uploadPath = `${directory}/${safeFilename}`;
    const insertionRange = this.insertionRange || {
      start: 0,
      end: 0,
    };

    this.setState({ isUploading: true, error: null });

    try {
      const uploadedPath = await createAttachmentFile(uploadPath, file);
      if (!uploadedPath) {
        throw new Error('Image upload failed');
      }

      if (!this.hasMounted) {
        return;
      }

      const uploadedFilename = uploadedPath.substring(uploadedPath.lastIndexOf('/') + 1);
      const encodedFilename = encodeURIComponent(uploadedFilename);
      const escapedLinkText = escapeOrgLinkText(linkText.trim());
      const link = escapedLinkText
        ? `[[file:${encodedFilename}][${escapedLinkText}]]`
        : `[[file:${encodedFilename}]]`;

      this.insertionRange = null;
      onInsert({
        target: this.props.target,
        link,
        start: insertionRange.start,
        end: insertionRange.end,
      });
      this.setState({
        file: null,
        isUploading: false,
        error: null,
      });
      this.props.onPendingChange(null);
    } catch (error) {
      if (this.hasMounted) {
        this.setState({
          isUploading: false,
          error: 'The image could not be uploaded. Check your connection and try again.',
        });
      }
    }
  }

  render() {
    const { target, canAddImage } = this.props;
    const { file, linkText, isUploading, error } = this.state;
    const isEnabled = canAddImage && !isUploading;

    return (
      <>
        <button
          type="button"
          className="header-content__insert-timestamp-button header-editor__insert-image-button"
          data-testid={`add-image-${target}`}
          disabled={!isEnabled}
          title={isEnabled ? 'Attach an image to this Org file' : 'Add images to synced Org files'}
          onClick={this.handleAddImage}
        >
          <i className="fas fa-image" aria-hidden="true" />
          Add image
        </button>
        <input
          ref={this.handleFileInputRef}
          className="header-editor__image-file-input"
          data-testid="image-file-input"
          type="file"
          accept="image/*"
          onChange={this.handleFileSelection}
        />
        {file || error ? (
          <div className="header-editor__image-composer" data-testid="image-attachment-composer">
            {file ? (
              <>
                <p className="header-editor__image-composer-description">
                  Attach {file.name} in the same folder as this Org file, in the {target} editor.
                </p>
                <label htmlFor={`image-attachment-link-text-${target}`}>Link text</label>
                <input
                  id={`image-attachment-link-text-${target}`}
                  className="header-editor__image-link-text"
                  data-testid="image-attachment-link-text"
                  type="text"
                  value={linkText}
                  disabled={isUploading}
                  onChange={this.handleLinkTextChange}
                />
                <div className="header-editor__image-composer-actions">
                  <button
                    type="button"
                    className="header-editor__insert-image-confirm"
                    data-testid="insert-image-confirm"
                    disabled={isUploading}
                    onClick={this.handleInsert}
                  >
                    {isUploading ? 'Uploading...' : 'Insert image'}
                  </button>
                  <button
                    type="button"
                    className="header-editor__insert-image-cancel"
                    data-testid="insert-image-cancel"
                    disabled={isUploading}
                    onClick={this.handleCancel}
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : null}
            {error ? (
              <p className="header-editor__image-upload-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }
}

(add-to-list 'load-path (file-name-directory load-file-name))
(require 'htmlize)
(load-library "tramp-gvfs")
(setq tramp-gvfs-enabled t)
(require 'org)
(require 'ox-html)
(org-babel-do-load-languages
 'org-babel-load-languages
 '((shell . t)
   (emacs-lisp . t)))

;; Don’t ask to execute a code block.
(setq org-confirm-babel-evaluate nil)

;; Emit `org-*' classes for source blocks, styled by the theme's
;; htmlize.css, instead of inline colours from the batch Emacs' face
;; settings (which are none, so nothing was highlighted).
(setq org-html-htmlize-output-type 'css)

(setq org-html-doctype "html5")
(setq org-html-validation-link nil)

;; Stable anchors: Org gives headings without a CUSTOM_ID a random id
;; (e.g. #org18dd005) that changes on every build, breaking shared deep
;; links. Derive a CUSTOM_ID from the heading title instead. Only the
;; export buffer is modified, never the source files.

(defun organice-doc--slugify (title)
  "Turn TITLE into an anchor id: lowercase, non-alphanumerics as `-'."
  (let* ((text (downcase (org-link-display-format title)))
         (slug (replace-regexp-in-string "[^a-z0-9]+" "-" text))
         (slug (replace-regexp-in-string "\\`-+\\|-+\\'" "" slug)))
    (if (string= slug "") "section" slug)))

(defun organice-doc--add-custom-ids (&rest _)
  "Give every heading without a CUSTOM_ID one derived from its title.
Existing CUSTOM_IDs are kept and reserved first. On a collision the
parent heading's id is prefixed; if that still collides, a numeric
suffix is appended."
  (let ((taken (make-hash-table :test #'equal)))
    (org-map-entries
     (lambda ()
       (let ((id (org-entry-get nil "CUSTOM_ID")))
         (when id (puthash id t taken)))))
    (org-map-entries
     (lambda ()
       (unless (org-entry-get nil "CUSTOM_ID")
         (let* ((slug (organice-doc--slugify
                       (or (org-get-heading t t t t) "")))
                (parent (save-excursion
                          (and (org-up-heading-safe)
                               (org-entry-get nil "CUSTOM_ID"))))
                (id slug))
           (when (and (gethash id taken) parent)
             (setq id (concat parent "-" slug)))
           (when (gethash id taken)
             (let ((base id) (n 2))
               (while (gethash (setq id (format "%s-%d" base n)) taken)
                 (setq n (1+ n)))))
           (puthash id t taken)
           (org-entry-put nil "CUSTOM_ID" id)))))))

(defun organice-doc--seed-random (&rest _)
  "Seed `random' so the remaining generated ids are reproducible.
Org still gives example blocks, special blocks and figures random
`orgXXXXXXX' ids; with a fixed seed they are identical across builds."
  (random "organice-documentation"))

(dolist (fn '(organice-doc--add-custom-ids organice-doc--seed-random))
  (if (boundp 'org-export-before-parsing-functions)
      (add-hook 'org-export-before-parsing-functions fn t)
    (add-hook 'org-export-before-parsing-hook fn t)))
